# v3 の束をまたぐ約束

2027-01-01 作成。各束の設計書(PR #385〜#396)の第三者レビューで、束どうしの受け渡しの名前・形・向きの食い違いが多く出た。この文書で1つに決め、各束の設計書はこれに合わせて直す。食い違ったときは、この文書を正本にする。変えるときは、この文書を先に直す PR を出す。

対象の束: A 土台と DB、B なくすもの、C 絵、D 画面の再編、E 従業員とお金、F 車両センター、G 貨物と産業、H 街、I 踏切と乗客、J 目標と均衡、K アプリの外回り、M 配信。

## 1. シミュレーションから外への知らせ方

今のコードには、外へ知らせる口として `Simulation.onDayClosed`・`onFiscalClose`(simulation.ts:617-620)と、街のニュースの `pushNews` がある。各束の設計は、これとは別にばらばらのコールバック(`onMoney`・`onMoneyDetail`・`onTownNews`・`onTownDay`・`onGoal`・`onRedevDone`・`onTownCargo`・`noteTownCargo` など)を足そうとしていた。これを、用途で3つの道に分ける。

### 1.1 シミュレーションの中の束どうし: `sim.bus`(新規 `src/shared/sim/events.ts`)

- 型付きの同期のイベントの仕組み。`bus.on(name, fn)` と `bus.emit(name, payload)` だけを持つ。登録は `Simulation` のコンストラクタの中で、各束の部品が行う(外から差し替えない)。
- 同期で、登録した順に呼ぶ。乱数を使う処理を中で呼ばない(決定性を守る)。
- セーブには入れない。受け取った側が必要な値を自分のセーブに持つ。
- 名前と形は5章の表で決める。新しい名前を足すときは、この文書の5章に1行足す。

### 1.2 DB へ書く出来事: `sim.records`(束 A の設計のとおり)

- DB へ書く1件ずつの出来事(お金の明細、目標の達成、シナリオの完了、街のニュース)は、`sim.records.push(e)` だけで渡す。テーブルへの書き方は束 A が持つ。
- 種類(`RecordEvent['kind']`)は `money`・`goal`・`scenario`・`townNews` の4つ。`townDay` は 1.3 に移す。決算は 1.3 に入れる。
- 容量の決まりを変える。束 A の「1,000件で古い物から捨てる」は、出来事がこぼれるのでやめる。
  - `sim.records.enabled` が false のとき(画面の中のシミュレーション、観戦ページ、テスト)は `push` は何もしない。サーバーだけが true にする。
  - サーバーは2秒ごと(仮)に `drain()` で全部取り出す。取り出さずに 50,000 件を超えたときだけ、ログに出して古い物から捨てる(壊れたときの守り)。
- お金の明細は、`Company` の `pay`・`earn` の中で直接 `records` に入れない。2章の表で「明細に1件ずつ書く」とした分類だけを、`Company.detail(kind, amount, note)` で入れる。運賃・運行費・給料など回数の多いものは、1日の締めで合計を1件ずつ書く(企画書25)。`onMoney`(束 E)と `onMoneyDetail`(束 B)は作らない。

### 1.3 1日の締めのまとめ: `onDayClosed` を広げる

- 今の `onDayClosed(day, routes)` を `onDayClosed(close: DayClose)` に広げる。`DayClose` は `{ day, routes, companies, towns, fiscal? }`。
  - `companies`: 会社ごとのその日の数字(束 A の `COMPANY_DAY`)
  - `towns`: 街ごとのその日の数字(束 H の `TOWN_DAY`。人口・段階・倍率・乗降・届いた貨物)
  - `fiscal`: その日に決算があった会社の決算(今の `onFiscalClose` をここにまとめる。多人数でも会社ごとに入る。今は1人用だけで呼ばれている)
- 街の数だけある行を `records` に積まないので、こぼれない。束 A は、これを今の `HistoryDb` の締めと同じトランザクションで書く。

## 2. お金の分類と明細

### 2.1 分類の決まり

今の `closeFiscalYear` は分類を決め打ちで並べていて(economy.ts:448-450)、分類を足すと決算から漏れる。v3 では、分類ごとの扱いを1つの表 `CAT_CLASS`(economy.ts)に持ち、`closeFiscalYear`・1日の損益・`profitTotalOf` はすべてこの表から計算する。PR は束 E の E1 で入れる(economy.ts を触る順番 B2〜B4 → E1 は変えない)。

| 区分 | 意味 | 1日の損益・週間ランキングの利益 | 決算・法人税 | 純資産 |
|---|---|---|---|---|
| 営業収入 | 本業の売上 | 入る | 入る | 現金で増える |
| 営業費用 | 本業の費用 | 入る | 入る | 現金で減る |
| 資産取得 | 建設・車両。`infra` に入り減価償却 | 入らない(今の `build`・`vehicle` の扱いのまま) | 償却で入る | ほぼ変わらない |
| 営業外 | 利息・売却益など | 入る | 入る | 変わる |
| 特別 | 本業と関係のない入出金 | 入らない | 入らない | 変わる。週間ランキングは `Weekly.shiftBase` で前後の差を消す |
| 振替 | 自社の中のお金の移し替え | 入らない | 入らない | 変わらない |

注: 今の `build`・`vehicle` は `COST_CATS` に入っていて 1日の `cost` には数えられている(economy.ts:375)。この挙動は変えない(区分の表で今と同じになるように置く)。上の表の「入らない」は決算の営業利益の話で、1日の `cost` は今のコードの値をそのまま保つ。実装では、今の挙動を壊さないことを PT で確かめる(全分類で、v2 と v3 の `today`・`history`・決算が同じ入力で同じ値)。

### 2.2 v3 で使う分類と明細の種類

明細(`MONEY_ENTRY.ENTRY_KIND`)は、下の表の「明細」の列の値に決める。束 A の `ENTRY_KIND` の一覧はこの表で置き換える。

| 内容 | 分類(`pay`・`earn` の cat) | 区分 | 明細 | 担当 |
|---|---|---|---|---|
| 運賃(乗客) | `fare-road`・`fare-rail`・`fare-air`(今のまま) | 営業収入 | 締めで合計1件 `daily_fare` | E |
| 運賃(貨物) | `freight-road`・`freight-rail`(新規) | 営業収入 | 締めで合計1件 `daily_freight` | G が分類を足し、E が画面に出す |
| 施設の売上 | `facility` | 営業収入 | 締めで合計1件 `daily_facility` | E |
| 補助金(政府の公募・過疎地) | `subsidy`(今のまま) | 営業収入 | 1件ずつ `subsidy_tender`・`subsidy_rural` | J |
| 運行費・給料・維持費 | `running`・`wage`・`upkeep` | 営業費用 | 締めで合計1件ずつ `daily_running`・`daily_wage`・`daily_upkeep` | E |
| 修繕費(毎日) | `repair`(新規) | 営業費用 | 締めで合計1件 `daily_repair` | E |
| 大規模修繕(修繕を選んだとき) | `repair` | 営業費用 | 1件 `major_repair` | E |
| 建て替え(車両) | `vehicle`(今のまま。fleet.ts:51) | 資産取得 | 1件 `rebuild_vehicle` | E |
| 建て替え(駅・施設など) | `build` | 資産取得 | 1件 `rebuild_structure` | E |
| 採用・研修・広告 | `recruit`・`training`・`ad` | 営業費用 | 1件ずつ `hire`・`training`、広告は締めで `daily_ad` | E |
| 物件の売買 | `acquire`(買う、今のまま)・`sale`(売る) | 今のまま | 1件ずつ `property_buy`・`property_sell` | E |
| 整地・撤去(車両センター) | `build` | 資産取得 | 1件ずつ `terraform`・`demolish` | F |
| 修繕積立金を積む・取り崩す | `reserve`(新規) | 振替 | 締めで1件 `reserve_in`、取り崩しは1件 `reserve_out` | E |
| 返金(v3 への更新) | `refund`(新規) | 特別 | 1件ずつ `refund_rival`・`refund_rights`・`refund_consult` | B |
| 目標の報酬 | `reward`(新規) | 特別 | 1件 `goal_reward` | J |
| シナリオの報酬 | `reward` | 特別 | 1件 `scenario_reward` | J |
| 寄付 | `donation`(新規) | ユーザー確認中(8章の U-3) | 1件 `donation` | J |
| 本社を建てる・建て替える・移転する | `hq`(新規) | ユーザー確認中(U-1) | 1件ずつ `hq_build`・`hq_rebuild`・`hq_move` | D |
| 大型建設事業 | `landmark`(新規) | ユーザー確認中(U-2) | 1件 `landmark_build` | J |
| 大型建設事業の維持費 | `upkeep` | 営業費用 | 締めの `daily_upkeep` に含める | J |
| 再開発への出資 | `invest`(新規) | ユーザー確認中(U-2) | 1件 `invest_redevelopment` | H |
| 産業への出資 | `invest` | ユーザー確認中(U-2) | 1件 `invest_industry` | G |
| 踏切の事故で失った車両 | お金は動かない | — | 1件 `crossing_accident`(金額は車両の帳簿の値、メモに路線) | I |
| 子会社の利益 | `subsidiary`(残すが v3 では増えない) | 今のまま | なし | B |
| コンサル料 | `consult`(v3 で増えない) | 今のまま | なし | B |

- 新しい分類はすべて `CAT_CLASS` に区分を持たせ、経営の「お金」の表(束 D の R-21)に名前を出す。
- 特別の区分の入出金は、週間ランキングの純資産の伸びを `Weekly.shiftBase(id, dNw)` で消す(束 B の返金と同じ)。
- 運賃の貨物の引数(`onFare` の4番目の引数 `freight`)は束 G の G-4 が足す。束 E の E4 は G-4 のあとに、その値で分類を分ける。束 E の設計の E4 から transit.ts の変更を外す。

## 3. 会社への知らせ

3つを用途で使い分ける。

| 仕組み | 持ち主 | 残るか | 使う場面 |
|---|---|---|---|
| `notify(key, …)` | 束 D(`shell/notice.ts`) | 残らない(画面の中だけ) | 画面の中で起きたことの短い知らせ。下の2つを画面に出すときの見た目もこれを使う |
| `frame.ev: CompanyEvent[]` | 束 I が型を作る(先に作った束が型を決める決まりは取りやめ、I が持つ) | 残らない | その会社がつないでいる間の出来事(踏切の事故、目標の達成、シナリオの完了、公募の結果、大規模修繕の時期)。画面は受け取ったら `notify` で出す |
| `Company.notices: CompanyNotice[]` | 束 B | `world.sav` に残り、`notice-ack` で消す | つないでいない間に起きても見せたいもの(v3 への更新のお知らせ、つないでいない間に起きた事故・達成・公募の結果) |

- サーバーは出来事を `frame.ev` に載せ、その会社がつないでいなければ `CompanyNotice` に入れる。両方に二重に入れない。
- `CompanyNotice` を画面に出す窓は、束 D の shell の部品(`notify` の「閉じるまで残る」形)で出す。束 B は `noticeModal.ts` を作らない。
- 世界のニュース(街の段階、人口の減少、再開発、踏切の事故の記事)は今の街のニュースの仕組みのまま。種類の名前は 5章の表に従う。

## 4. 地図に置く新しい物

### 4.1 持ち方

本社と大型建設事業は、施設(`map.facilities`)の1種類にしない。新しい `map.structures: Structure[]`(新規 `src/shared/world/structures.ts`)に持つ。

- 理由: 今のコードには `owner ?? 'player'` で自社の施設とみなす所が26か所あり、施設の1種類にすると1つでも見落としたときに、本社が売上・資産・物件・売りに出す対象に入る。`FACILITY_TYPES`(world/facilities.ts)、`removePlayer`(simulation.ts:150-161)、`assetValue`(economy.ts:611)、束 E の修繕の対象も、別に持てば何もしなくても外れる。
- 形: `{ id, kind: 'hq' | 'landmark', type, design, x, y, w, h, owner, built, state: 'building' | 'done', doneDay? }`。
- 置ける場所の判定は、施設と同じ関数(`planFacility` の場所の判定の部分)を共用する。`surfaceBuildingAt` は `structures` も見る(束 H の「新しく地図に置く物はこの層に載せる」約束)。
- 会社が消えたとき: 本社は消す。大型建設事業は残し、持ち主のない名所として残す(企画書24「完成した物は残す」)。
- 大型建設事業の名所としての集客は、`structures` から観光の計算(sightTiers.ts の仕組み)に足す口を束 J が作る。
- 束 D(本社)と束 J(大型建設事業)は、この型を共用する。最初に作る束(D の D5)が `structures.ts` を作り、J は種類を足す。

### 4.2 工事中の物

| 物 | 印 | 担当 |
|---|---|---|
| 大型建設事業の工事中 | `Structure.state = 'building'` | J |
| 再開発の工事中 | 束 H の `District.state = 'building'` | H |
| 産業への出資の工事中 | 束 G の `Industry` の工事の印 | G |

`map.construction`(今の建設中の印)は使わない(束 J の設計の「map.construction に載せる」はやめる)。

### 4.3 描く層(束 C)

- 本社・大型建設事業・工事中の囲い・産業の出資の段階の設備は、チャンクに描き、変わったときに `markDirty` する。どれも変わるのは日の単位なので、別の層に描くより軽い。
- 本社の看板の会社の色は、チャンクに描くときに色を付けて焼き込む。会社の色が変わったら、その会社の本社のチャンクを `markDirty` する。
- 再開発の囲いは地区の範囲(10〜14マス四方)の外周に描く。大型建設事業の囲いはその敷地に描く。
- ターミナル駅(大型建設事業)は「自社の駅の大きさのまま」なので、決まった大きさの1枚の絵ではなく、駅の上に重ねる飾りの部品として描く。
- 遮断機・警報灯・信号の灯り・待っている人は、乗り物と同じ毎コマの Sprite の層に置く。

## 5. 束どうしの名前と形

### 5.1 `sim.bus` のイベント

| 名前 | 出す束 | 形 | 受ける束 |
|---|---|---|---|
| `cargoDelivered` | G(`cargoUnload` の中) | `{ companyId, cargo: CargoKey, units, to: { kind: 'industry' | 'town', id }, tick }` | H(`to.kind === 'town'` の分を街の記録へ)、J(目標6・7・10) |
| `investStage` | G(工事が完成したとき) | `{ industryId, companyId, stage, maxStage, day }` | J(目標14) |
| `townTierUp` | H | `{ townId, from, to, day }` | J(目標8・12・16)、A(ニュースは records の townNews で別に書く) |
| `townFirstService` | H | `{ townId, companyId, day }` | J(過疎地の補助、目標8の対象) |
| `redevelopmentDone` | H | `{ townId, districtId, companyId, day }` | J(目標11) |
| `landmarkDone` | J | `{ structureId, companyId, type, day }` | J(目標13)、H(街の成長の扱い) |
| `crossingAccident` | I | `{ crossing: { x, y }, trainCompanyId, busCompanyId, routeIds, lostPassengers, tick }` | E(遅れの理由)、A(records の money の `crossing_accident` は I が直接入れる) |
| `facilityTraded` | E | `{ facilityId, from, to, tick }` | E 自身(来客の売上の作り直し)、J |
| `buildingDemolished` | F(車両センターの撤去) | `{ townId, x, y, pop, cause: 'center' }` | H(撤去で減った人口の扱い) |

- `onTownCargo`・`noteTownCargo`・`onGoal`・`onRedevDone`・`onDemolish` は作らない。

### 5.2 問い合わせの関数(読むだけ)

| 関数 | 持つ束 | 中身 |
|---|---|---|
| `CHAINS` | G(`industry/chains.ts`、新規) | `{ id: 'iron' | 'food' | 'wood', steps: CargoKey[][] }[]`。1つの段に複数の原料を持てる(食品工場は農産物か水産物) |
| `townSupply(townId, cargo)` | G | 街の在庫の割合(月の中で揺れないよう、直近30日の届いた量で計算する) |
| `consumeWood(town)` | G | 木材の在庫を使えたら true。呼ぶのは H の `growTown` |
| `townOfTile(x, y)` | H | 停留所は `Stop.townId`、建物は `map.owner`、空き地は街の範囲から |
| `servedBy(townId, days = 30)` | H | 直近の日数に、その街の停留所で乗せ降ろしをした会社の一覧。H が会社ごとの最後の日を街に持つ |
| `isDeclining(town)` | H | 寂れの判定を1か所にまとめる。食品の効果(日数を延ばす)はこの中で `townSupply` を読む |
| `stopDemandMul(stopId)` | I | 停留所の乗客の倍率。ほかの束は `registerStopMul(source, fn)` で足す(J の大型建設事業) |
| `stopDayCounts(stopId)` | I | その日の会社ごとの乗車・降車の数。J の過疎地の補助が使う |
| `facilityDailyCost(f)` | E(`moneyRates.ts`) | 施設1つの1日の費用(維持費+修繕費) |
| `addWait(stopId, reason, ticks)` | I | 遅れの記録。故障は E が `reason: 'breakdown'` で呼ぶ |

- 寂れの「街ごとの運んだ会社」は H が持つ。G は会社を `cargoDelivered` に入れて渡す。
- 型の名前は `CargoKey`(G の名前)に統一する。

### 5.3 同じファイルを触る順番

| ファイル | 順番 |
|---|---|
| `trainOps.ts` | I の PR 2(踏切の数行と v2 の予約の不具合の直し)が先、G-4 があと。G-4 は分割で積み荷の配列を新しく作り直すこと(`{...v}` の共有を避ける) |
| `towns.ts` | H が持つ。G は 5.2 の関数を用意し、`towns.ts` の行は H の PR で足す |
| `economy.ts` | B2〜B4 → E1(`CAT_CLASS`)→ E のほかの PR → J(報酬・寄付)。F は触らない |
| `transit.ts`(`onFare`) | G-4 が引数を足す → E4 |
| `fleet.ts` | G の R-06 → E の R-35 |
| `server/index.ts` | A1 → K-1 → A2 |
| `simulation.ts` | 各束は1日の締めの中の自分の位置(6章)に呼び出しを足すだけ。`sim.bus` の登録はコンストラクタの決まった場所にまとめる(A4 で場所を作る) |

## 6. 1日の締めの順番

1日の締めの tick では、次の順に行う。各束は自分の番号の位置に呼び出しを足す。

1. 10分ごとの区切りの支払いで、この tick に当たるもの(E)。区切りと締めが同じ tick になる会社(ID が 125 の倍数など)も、区切りを先に行う
2. 施設の来客の売上の確定(E)
3. 会社ごとの `endOfDay`(つないでいる会社だけ。今のまま)
4. 政府の日の処理(`governmentDay`、月末の課税と還元)
5. 物件の売り出しの処理(`processListings`)
6. 産業の日の処理(G: 運ばれない日数、出資の工事の進み → `investStage`)
7. 街の日の処理(H: その日の記録 → 段階の判定 → 倍率 → 寂れ。`townTierUp` などを出す)
8. 乗客の処理(I: 時間ごとの平均に混ぜる、停留所の魅力の決定)
9. 会社ごとの数字 `dayMetrics` を1回だけ計算する(純資産など。週間ランキング・目標・決算で同じ値を使う)
10. 目標とシナリオ(J)
11. 週間ランキング(`weekly.onDay`)
12. 産業の月の処理(今のまま)
13. 決算(会社ごと。`CAT_CLASS` から計算)
14. 路線の数字のまとめと `onDayClosed(close)`(A が DB に書く)

## 7. 共有ファイルの足し方

- `src/shared/protocol.ts`(束 D が持つ): 各束は自分の型を新しいファイル `src/shared/protocol/<束の英字>.ts`(例 `protocol/goals.ts`)に書く。`protocol.ts` には、D1 で作る束ごとの区切り(`// --- 束 J ---`)の中に、型の読み込みと、`Cmd`・`ServerMsg` の合併型に足す1行だけを書く。PR には「通信を変えた」と書く。
- `server/db/schema.ts`(束 A が持つ): 手順は足すだけで、取り込んだ手順は書き換えない。手順の番号は、develop-v3 に取り込む直前に最新に合わせて付け直す(取り込むとすぐ自宅に入り「済んだ手順」になるため)。列の追加も手順1つにし、6列の決まりに従う。
- 文(`src/shared/i18n/<言語>/ui.ts`・`rules.ts`): MULTI_AGENT の決まりどおり、関連するキーの近くに足す。v3 の新しい画面のキーは、D1 で作る束ごとの見出しの下に足す(末尾には足さない)。日本語は JAPANESE_RULES の手順で決め、試作の文を正本にしない。
- 用語: 試作の日本語の直しで決めた言葉を使う(例: 大型建設事業、スタジアム、開業支援、踏切事故、遅れの原因)。「遅れ」と「遅延」は、どちらにするか束 I の PR で JAPANESE_RULES の手順で決める。

## 8. つないでいない会社の扱い

| 場面 | 決まり |
|---|---|
| 守られる期間 | 最後のログインから14日(企画書5・TOWN_GROWTH_DESIGN)。サーバーが `sim.setLastLogin(id, day)` で渡し、シミュレーションは現実の時刻を読まない。守るかどうかは `sim.isProtected(id, day)` の1か所で決める |
| 1日の締めの中のつないでいる会社 | 締めの直前に空にせず、締めの時点でつないでいる会社を入れ直す(日をまたいでつなぎっぱなしの会社を落とさない) |
| 街の寂れ(H) | 守られている会社だけが運んでいた街は、その日を数えない |
| 産業の30日(G) | 出資した会社が守られている日は数えない |
| 目標の出来事の判定(J) | 出来事で決まる目標(6・7・8・10〜14・16)は、つないでいるかに関係なく判定する。1日の数字で決まる目標(2・3・5)は、つないでいる日だけ(今と同じく、つないでいない会社は止まっているため) |
| 工事(再開発・大型建設事業・出資) | つないでいなくても進む(払い済みのため) |
| 10分ごとの支払い(E) | つないでいない会社は止まっているので払わない(今の締めと同じ) |
| 大型建設事業の維持費 | つないでいない日は取らない。効果は止めない(束 J の決めてほしいことの5を、この決まりで決める) |

## 9. 成果物の置き場所

設計書は `docs/design/v3/` に置く。要件(V3_REQUIREMENTS.md)の「`docs/v3-design/束名.md`」は、この PR で `docs/design/v3/<束の英字>-<名前>.md` に直した。

## 10. 各束の設計書で直すところ

| 束 | 直すところ |
|---|---|
| A(#392) | 1.2 の容量の決まり(enabled と 50,000件)、`townDay` を 1.3 の `DayClose` へ、決算を `DayClose.fiscal` で受ける(economy.ts は触らない)、ENTRY_KIND を 2.2 の表に置き換え、schema.ts の番号の付け直しの決まり |
| B(#386) | 返金の分類 `refund`(特別)と明細の3種、`CompanyNotice` を 3章の使い分けで(窓は D の部品)、`onMoneyDetail` をやめ `Company.detail` に |
| C(#387) | 4.3 の描く層(本社・建設事業・囲い・出資の設備はチャンク+markDirty、看板の色を焼き込む、ターミナル駅は飾りの部品、遮断機などは Sprite)、工事中の印は 4.2 の表 |
| D(#393) | 本社を施設の1種類から `map.structures` へ(4.1)、本社の分類 `hq` は U-1 の結果で、protocol.ts の束ごとの区切りと i18n の見出しを D1 で作る、`notify` と `CompanyNotice` の窓(3章) |
| E(#394) | `CAT_CLASS` を E1 で入れる、`onMoney` をやめる、分類 `repair`・`reserve` と明細の種類(2.2)、E4 から transit.ts の変更を外し G-4 のあとに、`facilityDailyCost` を公開、`facilityTraded` を出す、締めの順番(6章の1・2) |
| F(#385、取り込み済み) | 撤去の人口は `buildingDemolished` を出す(onDemolish の代わり)、整地・撤去の明細の種類 `terraform`・`demolish` |
| G(#390) | `cargoDelivered`(会社と行き先を含む)、`investStage`、`CHAINS` の形、`townSupply`・`consumeWood` を用意し towns.ts は触らない、`onFare` の引数は G-4、trainOps.ts は I の PR 2 のあと、出資の分類 `invest`、産業の30日の守り(8章) |
| H(#388) | `townTierUp`・`townFirstService`・`redevelopmentDone` を出す、`townOfTile`・`servedBy`・`isDeclining` を用意、食品の効果と木材の行を H の PR に入れる、`buildingDemolished` の扱い、`TOWN_DAY` は `DayClose.towns`、ニュースは `records` の `townNews`、再開発の分類 `invest`、`setLastLogin`・`isProtected`、つないでいる会社の入れ直し |
| I(#396) | `frame.ev` の型を I が持つ、`crossingAccident` を出す、`stopDemandMul`・`registerStopMul`・`stopDayCounts`・`addWait` を公開、trainOps.ts を先に |
| J(#395) | 5章の名前と形に合わせる(`onCargoDelivered` などを 5.1 の名前に)、大型建設事業を `map.structures` へ(4.1)・`map.construction` を使わない、報酬の分類 `reward`(特別)、寄付・大型建設事業の分類は U-2・U-3 の結果、締めの順番(6章の9・10)、出来事の目標はつないでいなくても判定(8章)、維持費はつないでいない日は取らない |
| K(#389、取り込み済み) | 直すところなし |
| M(#391) | 直すところなし(束 C の描画の変更のあとに測り直す決まりは今のまま) |

## 11. ユーザーに確かめること

| 番号 | 内容 | 推奨 |
|---|---|---|
| U-1 | 本社に払うお金(最大90億円)を、その日の損益・決算・週間ランキングの利益に数えるか | 数えない(特別の区分)。企画書23「見た目だけで、有利・不利はない」に合わせ、週間ランキングの純資産の伸びも `shiftBase` で消す |
| U-2 | 大型建設事業・再開発への出資・産業への出資に払うお金を、資産として残すか、使ったお金(特別の支出)にするか | 大型建設事業は資産(建物として残り、減価償却する)。再開発と産業への出資は特別の支出(自社の物として残らないため)。どれも1日の損益・週間ランキングの利益には数えない |
| U-3 | 寄付で減った純資産を、週間ランキングで戻すか | 戻す(`shiftBase`)。寄付すると順位が下がるのでは、寄付する人がいなくなる。決算では企画書26のとおり利益から引く(上限は利益の1割) |
