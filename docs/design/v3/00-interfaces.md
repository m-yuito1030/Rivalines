# v3 の束をまたぐ約束

2027-01-01 作成。各束の設計書(PR #385〜#396)の第三者レビューで、束どうしの受け渡しの名前・形・向きの食い違いが多く出た。この文書で1つに決め、各束の設計書はこれに合わせて直す。食い違ったときは、この文書を正本にする。変えるときは、この文書を先に直す PR を出す。

対象の束: A 土台と DB、B なくすもの、C 絵、D 画面の再編、E 従業員とお金、F 車両センター、G 貨物と産業、H 街、I 踏切と乗客、J 目標と均衡、K アプリの外回り、M 配信。

各束の担当は、10章の自分の束の欄だけを読めば直せるようにしてある。1〜9章は、その根拠と全体の決まり。

## 1. シミュレーションから外への知らせ方

今のコードには、外へ知らせる口として `Simulation.onDayClosed`・`onFiscalClose`(simulation.ts:617-620)と、街のニュースの `pushNews` がある。各束の設計は、これとは別にばらばらのコールバック(`onMoney`・`onMoneyDetail`・`onTownNews`・`onTownDay`・`onGoal`・`onRedevDone`・`onTownCargo`・`noteTownCargo`・`onDemolish` など)を足そうとしていた。これを、用途で4つの道に分ける。これらのコールバックは作らない。

### 1.1 シミュレーションの中の束どうし: `sim.bus`(新規 `src/shared/sim/events.ts`)

- 型付きの同期のイベントの仕組み。`bus.on(name, fn)` と `bus.emit(name, payload)` だけを持つ。
- 作るのは `Simulation` のコンストラクタの最初。`Transit`・`Industries`・街の処理などには、コンストラクタの引数(または `attachBus(bus)`)で同じ `bus` を渡す。登録は `Simulation` のコンストラクタの中の決まった場所(A0 で場所を作る)にまとめる。
- `bus` を渡さずに作った部品(単体テスト)は、何もしない `NULL_BUS` を使う。`emit` は何も起きず、テストはそのまま動く。受け手を確かめるテストは `new SimBus()` を渡して `on` で受け取る。
- 受け手は、受け取った値を自分の記録(配列や数)に足すだけにし、重い処理や判定は6章の自分の番で行う。乱数を使わない(決定性を守る)。
- セーブには入れない。受け取った側が必要な値を自分のセーブに持つ。
- 名前と形は5章の表で決める。新しい名前を足すときは、この文書の5章に1行足す。

### 1.2 DB へ書く出来事: `sim.records`(束 A)

- `sim.records` の骨組み(`push`・`drain`・`enabled`、上限 50,000 件)は束 A の A0 で作る。DB への書き込みがつながる A4 までは、サーバーは `drain()` で取り出して捨てるだけ。
- DB へ書く1件ずつの出来事は `sim.records.push(e)` だけで渡す。種類(`RecordEvent['kind']`)は `money`・`goal`・`scenario`・`townNews` の4つ。テーブルへの書き方は束 A が持つ。
- `sim.records.enabled` が false のとき(画面の中のシミュレーション、観戦ページ、テスト)は `push` は何もしない。サーバーだけが true にする。
- サーバーは2秒ごと(仮)に `drain()` で全部取り出す。取り出さずに 50,000 件を超えたときだけ、ログに出して古い物から捨てる(壊れたときの守り)。束 A の「1,000件で古い物から捨てる」はやめる。
- 起動の順番は「`Simulation` を作る → `records.enabled = true` → v3 への更新(束 B の `applyV3Upgrade`、束 J のまとめ達成)→ `world.sav` を1回保存 → `drain()` で書く → つなぎを受け付ける」。更新で出る返金の明細を落とさず、二重にもしないため。この順番の形は束 B の B1 が A0 のあとに作り、DB に関わる中身(`drain()` を DB に書く、起動したときの `setLastLogin`)は A4 で入れる(PM 決定)。

### 1.3 お金の明細: `Company` の帳簿の口

- `Company` は自分の会社 ID を知らない。そこで `Simulation` が会社を作る・読み込むときに `company.ledger = (e) => sim.records.push({ kind: 'money', companyId: id, tick: sim.tick, ...e })` を付ける(1人用のゲームでは会社 ID 0 で付ける。records が無効なので何も書かれない)。
- `ledger` を付ける数行と `Company.detail` の口は、束 A の A0 で作る。E1 までは `records` に積むだけで、分類の表(`CAT_CLASS`)は E1 で入る(PM 決定)。
- `Company.detail(entryKind, amount, opts?: { counterpartId?, note? })` が `ledger` を呼ぶ。`COUNTERPART_ID`(相手の会社)と `NOTE_TEXT` は `opts` で渡す。
- 明細に1件ずつ書くのは、2.3 の表で「1件ずつ」とした種類だけ。運賃・運行費・給料など回数の多いものは、1日の締めで合計を1件ずつ書く(企画書25)。

### 1.4 1日の締めのまとめ: `onDayClosed(close: DayClose)`

- 今の `onDayClosed(day, routes)` を `onDayClosed(close: DayClose)` に広げる。`DayClose` は `{ day, routes, companies, towns, fiscal }`。
  - `companies`: 会社ごとのその日の数字(束 A の `COMPANY_DAY`)。現金と純資産は6章の11番で1回だけ計算した値を入れる(画面・ランキング・DB で値が食い違わないように)。
  - `towns`: 街ごとのその日の数字(束 H の `TOWN_DAY`)。街の数だけある行を `records` に積まないので、こぼれない。
  - `fiscal`: その日に決算があった会社の決算の一覧(会社 ID 付き)。今の `onFiscalClose` は廃止し、ここにまとめる。
- 直す所: `server/history.ts` とそのテスト `history.test.ts`、`onFiscalClose` を使っている `src/client/main.ts:613` と `economy.test.ts:327`。
- 束 A は、これを今の `HistoryDb` の締めと同じトランザクションで書く。

### 1.5 会社ごとの出来事: `sim.companyEvents`

- `frame.ev` と `CompanyNotice`(3章)に入れる出来事は、シミュレーションの中で `sim.companyEvents.push(companyId, ev: CompanyEvent)` に入れる。`CompanyEvent` の型は束 I が `src/shared/protocol/events.ts` に作る。
- サーバーは毎回の送信のときに `sim.companyEvents.take(companyId)` で取り出し、その会社がつないでいれば `frame.ev` に載せ、つないでいなければ `Company.notices` に移す(3章)。
- セーブには入れない(1回の送信の間しか残らない)。つないでいない会社の分は送信を待たず、その tick の終わりにサーバーが `notices` に移す。
- 入れ物の `sim.companyEvents`(`push`・`take`)と、サーバーが `frame.ev` か `notices` に振り分ける処理は、束 I の PR 3(事故とログアウト)で作る(PM 決定)。ほかの束(E・J など)は、それを使って出来事を入れるだけにする。I の PR 3 より先に出す束は、この口ができるまで出来事を入れる行を足さない。

## 2. お金の分類と明細

### 2.1 分類の印 `CAT_CLASS`

今のコードでは、分類の扱いが4か所に分かれている。`REVENUE_CATS`・`COST_CATS`(1日の損益と週間ランキングの利益、economy.ts:86-103)、`closeFiscalYear` の決め打ちの並び(economy.ts:448-450)、`spend` の中で建設を `infra` に足す処理、`assetValue`。分類を足すと、どれかから漏れる。

v3 では、分類ごとに3つの印を1つの表 `CAT_CLASS`(economy.ts)に持ち、4か所すべてをこの表から計算する。PR は束 E の E1 で入れる(economy.ts を触る順番は 5.3)。E1 では、2.1 と 2.2 の全部の分類(`freight-road`・`freight-rail`・`repair`・`reserve`・`refund`・`reward`・`donation`・`hq`・`landmark`・`invest` を含む)を一度に表に入れる。B・D6・G-5・H7・J は表を触らず、自分の分類で `earn`・`pay` を呼ぶだけにする(PM 決定)。

| 印 | 値 | 使う所 |
|---|---|---|
| `day` | `'rev'`・`'cost'`・なし | 1日の売上と費用、`history`、週間ランキングの利益(`profitTotalOf`) |
| `fiscal` | `'rev'`・`'running'`・`'upkeep'`・`'nonop'`・`'special'`・なし | 決算の各行 |
| `asset` | `'infra'`(減価償却する)・`'hq'`(値下がりしない)・なし | 資産への足し方 |

今の挙動は、この3つの印で次のとおりそのまま表せる。E1 では、今のすべての分類について v2 と v3 で `today`・`history`・決算・`infra` が同じ入力で同じ値になることを PT で確かめる。ただし、車両基地・車両センター・番線の追加・施設の建設の払いの `infra` だけは例外で、v3 では `infra` に入らない(11章の建設費の二重計上の直し。束 E の E-staff-money.md 2章)。

| 分類 | day | fiscal | asset | 今のコードの根拠 |
|---|---|---|---|---|
| `fare-road`・`fare-rail`・`fare-air`・`facility`・`subsidiary`・`toll-in`・`realestate`・`subsidy` | rev | rev | | REVENUE_CATS、決算の revenue |
| `sale` | rev | special | | 決算の special |
| `gift-in` | rev | | | REVENUE_CATS にあり決算にない |
| `build` | cost | | infra | COST_CATS、決算は償却で入る |
| `vehicle` | cost | | | COST_CATS、infra に入らない(車両は assetValue で数える) |
| `running` | cost | running | | |
| `upkeep`・`toll-out`・`ad`・`training`・`levy`・`wage`・`recruit` | cost | upkeep | | 決算の upkeep の行 |
| `consult` | | upkeep | | COST_CATS にないが決算の upkeep にある |
| `interest` | cost | nonop | | |
| `acquire`・`tax`・`dividend`・`gift-out` | cost | | | COST_CATS にあり決算にない |

### 2.2 v3 で足す分類

| 分類 | day | fiscal | asset | 週間ランキングの純資産 | 決めた根拠 |
|---|---|---|---|---|---|
| `freight-road`・`freight-rail` | rev | rev | | そのまま | R-07 |
| `repair` | cost | upkeep | | そのまま | 企画書27 |
| `refund` | | | | `shiftBase` で前後の差を消す | 企画書8・R-18 |
| `reward`(目標・シナリオ) | | | | `shiftBase` で消す | ユーザー決定(報酬は週間ランキングに数えない) |
| `donation` | | 下の決まり | | `shiftBase` で消す | ユーザー決定(2027-01-01) |
| `hq` | | | hq | 変わらない(下の決まり) | ユーザー決定(2027-01-01) |
| `landmark` | | | infra | 変わらない(資産になるので) | ユーザー決定(2027-01-01) |
| `invest`(再開発・産業への出資) | | | | 減る(`shiftBase` しない) | ユーザー決定(2027-01-01) |
| `reserve`(積立金への振替) | | | | 変わらない(現金が減り `reserve` が増える振替。下の決まり) | 企画書27 |

- 寄付: 決算では、今期の寄付の合計 `fy.donation`(`pay('donation', …)` で入る)から、`min(fy.donation, 税引き前利益 × 0.1)` を税引き前利益から引く(企画書26)。同じ値を別に持たない。この差し引きは、束 J が自分の番(J4)で economy.ts の決算に入れる(PM 決定)。
- 本社: 払った額をそのまま会社の `hqAsset` に足す(値下がりしない)。建てても純資産は変わらない。建て替え・移転では、古い本社の分を `hqAsset` から外す(その分だけ純資産は減る)。外した分も週間ランキングの純資産の伸びからは `shiftBase` で消す(企画書23「有利・不利はない」)。`assetValue` は `hqAsset` を足す。
- 大型建設事業: `infra` に入れて今の建設と同じく減価償却する。値段は企画書24の決まった額で、国策の `buildMul` と新しい会社への追い風の 0.7 は掛けない(`spend` ではなく、倍率を掛けない払い方 `payExact` を使う)。
- 積立金: 会社の `reserve`(積立金の残高)を持つ。積むのは振替で、どの印も付けない(現金が減り `reserve` が増える。純資産は変わらない。`netWorth` は `reserve` を足す)。積立金から払う修繕は、`repair` の費用として数え、現金ではなく `reserve` から引く(`payFromReserve('repair', amount)`)。

### 2.3 明細の種類(`MONEY_ENTRY.ENTRY_KIND`)

束 A の一覧は、この表で置き換える。「1件ずつ」は出来事ごとに `Company.detail` で書く。「締めで合計」は1日の締めで会社ごとに1件書く。

| 種類 | 書き方 | 分類 | 担当 |
|---|---|---|---|
| `daily_fare`・`daily_freight`・`daily_facility`・`daily_toll_in`・`daily_realestate` | 締めで合計 | 各収入 | E。`daily_freight`(分類 `freight-road`・`freight-rail`)の受け手の分類は E4 で分ける。G-4 は `onFare` に5番目の引数 `freight` を足すだけで、分類も明細も足さない |
| `daily_running`・`daily_wage`・`daily_upkeep`・`daily_repair`・`daily_ad`・`daily_interest`・`daily_toll_out` | 締めで合計 | 各費用 | E |
| `reserve_in` | 締めで合計 | 積立 | E |
| `major_repair`(メモに「積立金から」か「現金から」) | 1件ずつ | `repair` | E |
| `rebuild_vehicle` | 1件ずつ | `vehicle`(今の fleet.ts:51 のまま) | E |
| `rebuild_structure` | 1件ずつ | `build` | E |
| `hire`・`training` | 1件ずつ | `recruit`・`training` | E |
| `property_buy`・`property_sell` | 1件ずつ | `acquire`・`sale` | E |
| `loan_borrow`・`loan_repay` | 1件ずつ | 分類なし(現金と借入だけ) | E |
| `gift_in`・`gift_out`(会社どうしの送金。相手の会社を `counterpartId` に) | 1件ずつ | `gift-in`・`gift-out` | E |
| `corporate_tax`・`dividend` | 1件ずつ(決算のとき) | `tax`・`dividend` | E |
| `gov_levy`・`gov_redistribution`(月末の課税と還元) | 1件ずつ | `levy`・`subsidy` | E |
| `subsidy_tender`・`subsidy_rural` | 1件ずつ | `subsidy` | J |
| `terraform`・`demolish` | 1件ずつ | `build` | F |
| `refund_rival`・`refund_rights`・`refund_consult` | 1件ずつ | `refund` | B |
| `goal_reward`・`scenario_reward` | 1件ずつ | `reward` | J |
| `donation` | 1件ずつ | `donation` | J |
| `hq_build`・`hq_rebuild`・`hq_move` | 1件ずつ | `hq` | D |
| `landmark_build` | 1件ずつ | `landmark` | J |
| `invest_redevelopment` | 1件ずつ | `invest` | H |
| `invest_industry` | 1件ずつ | `invest` | G |
| `crossing_accident`(金額は失った車両の帳簿の値、お金は動かない) | 1件ずつ | なし | I |

- 子会社の利益(`subsidiary`)とコンサル料(`consult`)は分類として残すが、v3 では増えない(束 B)。明細は作らない。
- 返金は `earn('refund', …)` で入れる(`refund()` という別の関数は作らない)。

## 3. 会社への知らせ

| 仕組み | 持ち主 | 残るか | 使う場面 |
|---|---|---|---|
| `notify(key, …)` | 束 D(`src/client/ui/shell/notice.ts`) | 残らない(画面の中だけ) | 画面の中で起きたことの短い知らせ。下の2つを画面に出すときの見た目もこれを使う |
| `frame.ev: CompanyEvent[]` | 型は束 I(`protocol/events.ts`) | 残らない | その会社がつないでいる間の出来事(踏切事故、目標の達成、シナリオの完了、公募の結果、大規模修繕の時期 `majorRepairDue`。種類の名前は出す束が決め、束 I の合併型に足す)。画面は受け取ったら `notify` で出す |
| `Company.notices: CompanyNotice[]` | 束 B | `world.sav` に残り、`notice-ack` で消す | つないでいない間に起きても見せたいもの(v3 への更新のお知らせ、つないでいない間に起きた事故・達成・公募の結果)。画面へは束 B の新しいメッセージ `notices` で送る |

- シミュレーションは出来事を 1.5 の `sim.companyEvents` に入れるだけ。サーバーが、つないでいる会社には `frame.ev` で、つないでいない会社には `notices` に移す。両方に二重に入れない。
- `CompanyNotice` は `kind: 'v3-upgrade' | 'event'` の合併型にする(PM 決定)。`'v3-upgrade'` は更新のお知らせ(返金などの項目を持つ)。`'event'` はつないでいない間の出来事で、`ev: CompanyEvent` をそのまま包む。サーバーが `sim.companyEvents` から `notices` に移すときは `'event'` で包む。
- `'v3-upgrade'` の返金の1件は `{ reason: 'rival' | 'right' | 'consult', name?: string, town?: string, facility?: FacilityType, amount: number }`。`name` は競合会社の名前だけに使う。独占権の返金は `town`(街の名前)と `facility`(施設の種類)を入れ、画面で `tr('{town}の{kind}', { town, kind: tr(FACILITY_SPECS[facility].name) })` のように組み立てる(表示は束 D。PM 決定 2027-01-02)。明細の `note` は日本語の文のままでよい。
- `CompanyNotice` を画面に出す窓は、束 D の shell の部品(`notify` の「閉じるまで残る」形)で出す。`'event'` は `frame.ev` と同じ `registerEventText` の文で出す。
- 世界のニュース(街の段階、人口の減少、再開発、踏切事故の記事)は今の街のニュースの仕組みのまま。

## 4. 地図に置く新しい物

### 4.1 持ち方

本社と大型建設事業は、施設(`map.facilities`)の1種類にしない。新しい `map.structures: Structure[]`(新規 `src/shared/world/structures.ts`)に持つ。

- 理由: 今のコードには `owner ?? 'player'` で自社の施設とみなす所が26か所あり、施設の1種類にすると、1つでも見落としたときに本社が売上・資産・物件・売りに出す対象に入る。`FACILITY_TYPES`(world/facilities.ts)、`removePlayer`(simulation.ts:150-161)、`assetValue`(economy.ts:611)、束 E の修繕の対象も、別に持てば何もしなくても外れる。
- 形: `{ id, kind: 'hq' | 'landmark', type, design, x, y, w, h, owner, ownerName, townId, built, state: 'building' | 'done', doneDay?, stalled?, stationId? }`。
  - `ownerName`: 会社が消えたあとも、名所の名札に建てた会社の名前を出す(アカウントを消したときは束 A の決まりで名前を消し、`ownerName` も空にする)。
  - `townId`: 建てた街(5.2 の `townOfTile` で決める)。
  - `stalled`: つないでいない日など、効果を止めている印(8章)。
  - `stationId`: ターミナル駅のときの、元の自社の駅。ターミナル駅は駅の上に重ねる飾りで、`w`・`h` は駅の大きさから取る。
- 置ける場所の判定は、施設と同じ関数(`planFacility` の場所の判定の部分)を共用する。`surfaceBuildingAt` 用のマスの集合 `STRUCTURE_TILE` を `structures` から作る。ターミナル駅は駅のマスなので入れない。
- 会社が消えたとき: 本社は消す。大型建設事業は残し、持ち主のない名所として残す(企画書24「完成した物は残す」)。
- 名所としての集客は、`structures` から観光の計算(sightTiers.ts の仕組み)に足す口を束 J が作る。
- 送り方とセーブ: `map.structures` は `world.sav` に入れる。画面と観戦ページへは、今の施設と同じく版の番号 `map.structureVer` が変わったときだけ全部を送る(数が少ないため差分にしない)。画面(`main.ts`)と観戦ページ(`watch/main.ts`)の両方で受け取る。
  - メッセージ: `{ type: 'structures'; ver: number; list: Structure[] }`(`ServerMsg` に足す)。
  - 版の名前(PM 決定): 地図の側の版は、サーバーでも画面・観戦ページでも `map.structureVer`(画面は受け取った `ver` をここに入れる)。`server/replicate.ts` の `Client` が覚える「その接続に送った版」だけを `structuresVer` にする(今の `facVer` と同じ形)。今の路線・停留所の構造のメッセージ `struct`・`structd` と、その版 `structVer` とは別物で、名前を混ぜない。
- 問い合わせの答えの形: v3 で足す問い合わせ(束 A の古い決算、束 I の停留所のグラフ・路線の遅延など)の答えは、今の `{ type: 'res'; req; res }` の形にそろえる。問い合わせごとに新しい答えのメッセージの型は作らない。
- 束 D(本社)と束 J(大型建設事業)は、この型を共用する。最初に作る束(D の D6)が `structures.ts` を作り、J は種類を足す。

### 4.2 工事中の物

| 物 | 印 | 担当 |
|---|---|---|
| 大型建設事業の工事中 | `Structure.state = 'building'` | J |
| 再開発の工事中 | 束 H の `District.state = 'building'` | H |
| 産業への出資の工事中 | 束 G の `Industry` の工事の印 | G |

`map.construction`(今の建設中の印)は使わない。

### 4.3 描く層(束 C)

- 本社・大型建設事業・工事中の囲い・産業の出資の段階の設備は、チャンクに描き、変わったときに `markDirty` する。どれも変わるのは日の単位なので、別の層に描くより軽い(束 C の設計の「産業と出資の設備は別の層」はこれに直す)。
- 本社の看板の会社の色は、チャンクに描くときに色を付けて焼き込む。会社の色が変わったら、その会社の本社のチャンクを `markDirty` する。
- バス停の屋根は会社の色にする(ユーザー決定。今は決まった青 0x2f7dd1)。白い屋根の絵に会社の色を付ける。
- 再開発の囲いは地区の範囲(10〜14マス四方)の外周に描く。大型建設事業の囲いはその敷地に描く。
- ターミナル駅(大型建設事業)は、駅の上に重ねる飾りの部品として描く。
- 遮断機・警報灯・信号の灯り・待っている人は、乗り物と同じ毎コマの Sprite の層に置く。
- 夜の色付けの方法の変更は、束 C の最初の PR に前倒しする(ユーザー決定)。

## 5. 束どうしの名前と形

### 5.1 `sim.bus` のイベント

| 名前 | 出す束 | 形 | 受ける束 |
|---|---|---|---|
| `cargoDelivered` | G(`cargoUnload` の中) | `{ companyId, cargo: CargoKey, units, to: { kind: 'industry' | 'town', id }, tick }` | H(`to.kind === 'town'` の分を街の記録へ)、J(目標6・7・10) |
| `investStage` | G(出資の工事が完成したとき) | `{ industryId, companyId, stage, maxStage, day }` | J(目標14) |
| `townTierUp` | H | `{ townId, from, to, day }` | J(目標8・12・16) |
| `townFirstService` | H(街の `everServed` が false から true に変わったときだけ。1つの街で1度) | `{ townId, companyId, day }` | J(過疎地の補助) |
| `redevelopmentDone` | H | `{ townId, districtId, companyId, day }` | J(目標11) |
| `landmarkDone` | J | `{ structureId, companyId, type, day }` | J(目標13)、H(街の成長の扱い) |
| `crossingAdded` | 地図(`roads.ts` の `connect` と `rails.ts` の `connectRail` が踏切を作ったときに呼ぶフック `map.onCrossing` を、`Simulation` が `bus.emit` につなぐ。束 I が足す) | `{ x, y }` | I(踏切の一覧と、走っている電車の「次の踏切」の作り直し) |
| `crossingAccident` | I | `{ crossing: { x, y }, trainCompanyId, busCompanyId, routeIds, lostPassengers, tick }` | I(遅れの記録と大きな遅れの知らせ)。明細と会社への知らせは I が直接入れる |
| `facilityTraded` | E | `{ facilityId, from, to, tick }` | E(来客の売上の作り直し)、J |
| `buildingDemolished` | F(車両センターの撤去) | `{ townId, x, y, pop, cause: 'center' }` | H(撤去で減った人口の扱い) |

- 出し方(PM 決定): `GameMap` に任意のフック `onCrossing?: (x, y) => void` を持たせる。`roads.ts` の `connect` と `rails.ts` の `connectRail` は、道路と線路が交わって踏切ができたときにだけこれを呼ぶ。`Simulation` はコンストラクタで `map.onCrossing = (x, y) => bus.emit('crossingAdded', { x, y })` とつなぐ。画面の側の地図とテストでは空のまま(何も起きない)。
- このため、道路・線路を置く処理を持つ束は、自分で `crossingAdded` を出さない。プレイヤーの建設、街の道路(束 H。会社の線路を横切ってよい、ユーザー決定)、車両センターの線路(束 F の `layCenterTrack`)は、どれも `connect`・`connectRail` を通るので、同じフックで出る。

### 5.2 問い合わせの関数(読むだけ)

| 関数 | 持つ束 | 中身 |
|---|---|---|
| `CHAINS` | G(`industry/chains.ts`、新規) | `{ id: 'iron' | 'food' | 'wood', steps: CargoKey[][] }[]`。1つの段に複数の原料を持てる(食品工場は農産物か水産物) |
| `townSupply(townId, cargo)` | G | 直近30日に街に届いた量を、街の30日分の需要で割った値。月初めの在庫の減り方で揺れないよう、在庫ではなく届いた量で数える。届いた量の記録(街ごと・種類ごと・直近30日)は G が持つ |
| `consumeWood(town)` | G | 木材を使えたら true。呼ぶのは H の `growTown` |
| `townOfTile(x, y)` | H | 停留所は `Stop.townId`、建物は `map.owner`、空き地は街の範囲から |
| `servedBy(townId, days = 30)` | H | 直近の日数に、その街の停留所で乗せ降ろしをした会社の一覧。H が会社ごとの最後の日を街に持つ |
| `isDeclining(town)` | H | 寂れの判定を1か所にまとめる。食品の効果(寂れ始めるまでの日数を延ばす)はこの中で `townSupply` を読む |
| `stopDemandMul(stopId, hour, holiday)` | I | 停留所の乗客の倍率。ほかの束は `registerStopMul(source, fn: (stopId, hour, holiday) => number)` で足す(J の大型建設事業) |
| `stopDayCounts(stopId)` | I | その日の会社ごとの乗車・降車の数。J の過疎地の補助が使う |
| `facilityDailyCost(f)` | E(`moneyRates.ts`) | 施設1つの1日の費用(維持費+修繕費) |
| `addWait(stopId, reason: DelayReason, ticks, routeId?)` | I(`network/delays.ts`) | 遅れの記録。停留所ごとの理由の記録に足し、`routeId` を渡すと路線ごとの記録にも足す。`DelayReason` は `'crossing' \| 'jam' \| 'signal' \| 'accident' \| 'breakdown'`(踏切・渋滞・赤信号・事故・故障。束 I の `protocol/events.ts` に置く。I-crossing-passengers.md 5.5)。故障は E が `'breakdown'` で呼ぶ(発車の処理の中で、車両の `v.wr` を0に戻したあとに呼ぶ) |
| `registerStopAttr(fn: (stopId) => number)` | I(`network/stopStats.ts`) | 停留所の魅力に掛ける「状態」の倍率を足す口。束 E が R-35 の停留所の調子を渡す。渡されていなければ1 |
| `Industries.industryFunders(industryId): number[]` | G | 出資した会社の一覧。同じ会社は1つにまとめ、0(持ち主なし)は含めない。会社が消えたら外れる。束 J が、読み込んだときの目標14の判定と、出資した会社の表示に使う |

- 型の名前は `CargoKey`(G の名前)に統一する。
- `onFare` の貨物の印は5番目の引数 `freight?: boolean`(今は `(mode, amount, routeId, vehicleId)` の4つ)。G-4 が足す。

### 5.3 同じファイルを触る順番

| ファイル | 順番 |
|---|---|
| `trainOps.ts` | 束 G だけが触る(束 I は `transit.ts` の分割・併合の包みと `releaseAll` で `resync` を呼び、`trainOps.ts` は触らない。この呼び出しは I の PR 2 で入った)。G-4 は分割で積み荷の配列を新しく作り直す(`{...v}` の共有を避ける)。束 E の E5 も分割と併結の `built` の引き継ぎで触るので、G-4 のあとにする |
| `towns.ts` | H だけが触る。G は 5.2 の関数を用意し、`towns.ts` の行は H の PR で足す |
| `economy.ts` | A0(`Company.ledger`・`detail` の口だけ。最初)→ B2〜B4(取り込み済みの設計。A0 の `detail` を使う)→ E1(`CAT_CLASS`。2.1・2.2 の全部の分類を入れる)。E1 のあとは、E のほかの PR・D6(本社)・G-5(出資)・H7(再開発)・J(報酬・寄付の決算の差し引き)は、`simulation.ts` と同じく関数を足すだけにし、あとから出す側が載せ直す(並行できる。PM 決定)。`CAT_CLASS` の表は E1 のあと誰も触らない。F と A(A0 を除く)は触らない |
| `transit.ts` | 束 I の PR 2(踏切、バス停を踏切に置かない、分割・併合の包みと `releaseAll` の `resync`。PR 3 の予定を前倒しで入れた)→ PR 3(ログアウトしたバス、事故で消えるバスの扱い、`onAccident`)→ G-4(`addRoute` の判定、既定の車種、`onFare` の引数)→ E4(`onFare` の受け手で分類を分ける。transit.ts は触らない)。H6(経路のマスの集合)は H5 のあとで、I の PR 3 と G-4 のあとに載せる。束 F の R-43(748行の1か所)は小さいので、先に出たものに載せ直す |
| `motion.ts` | 束 I の PR 1 → 2 → 3(束 I の中で1つずつ)→ G-4(`onFare` の引数だけ。`transit.ts` の順番に合わせて I の PR 3 のあと)。I の PR 5・6 は PR 3 のあとで、G-4 とは前後を問わず、あとから出す側が載せ直す → E5(発車のときの故障。I の PR 6 の `addWait` と G-4 のあと) |
| `passengerFlow.ts` | 束 I の PR 4(平日と休日、時間帯の行き先など、大きく書き換える)→ PR 5 → PR 7。G-4(`onFare` の引数だけ)と H2(`dayPax` の1行)は、I の PR 4 のあとに載せる。I の PR 5・7 とは前後を問わず、あとから出す側が載せ直す |
| `fleet.ts` | G の R-06(G-4)が先、E の R-35 があと |
| `server/index.ts` | A0(2秒ごとの `drain()`)→ A1 → B1(起動の順番の形)→ K-1 → A2 → H3(最後のログインの本体と、会社がつないだとき・締めの前の `setLastLogin` の呼び出し)→ A4(DB への書き込み、起動の順番の中身、起動したときの全アカウント分の `setLastLogin`) |
| `simulation.ts` | A0 が `sim.bus`・`records`・`ledger`、1日の締めの15段の枠と11番の `dayMetrics`、`DayClose` の型を作る。各束は6章の自分の番に呼び出しを足すだけ。`sim.bus` の登録はコンストラクタの決まった場所(A0 で作る)にまとめる |
| 全体の最初 | 束 A の A0(土台の骨組み)は前提なしで、v3 のどの PR よりも先に出す。B1(起動の順番の形)、B2〜B4(`detail`)、E1、H1・H3、I の PR 2・3、G-3 などは A0 のあと(PM 決定。A0・A4・B1・H3 の順番の循環をなくすため) |

## 6. 1日の締めの順番

今の1日の締めは0時(simulation.ts:476)。束 I の設計にある「朝6時の締め」は、乗客の時間ごとの数を混ぜる処理も含めて、すべてこの0時の締めの8番で行う。

1. 10分ごとの区切りの支払いで、この tick に当たるもの(E)。区切りと締めが同じ tick になる会社(会社 ID が 125 の倍数、1人用の会社 ID 0)も、区切りを先に行う
2. 施設の来客の売上の確定(E)
3. 会社ごとの `endOfDay`(つないでいる会社だけ。今のまま)
4. 政府の日の処理(`governmentDay`、月末の課税と還元)と、v3 の政府の処理 `govExtrasDay`(J: 公募の締め切りと決定、過疎地の補助、追い風の期限)
5. 物件の売り出しの処理(`processListings`)
6. 産業の日の処理(G: 運ばれない日数、出資の工事の進み → `investStage`)
7. 街の日の処理(H: その日の記録 → 段階の判定 → 倍率 → 寂れ → 道路の直し。`townTierUp` などを出す)
8. 乗客の処理(I: 時間ごとの平均に混ぜる、停留所の魅力の決定)
9. 修繕(E: 期限が過ぎた大規模修繕の自動の修繕、時期の知らせ)と、大型建設事業の工事の進みと維持費(J)
10. 目標とシナリオ(J)。報酬はここで払う
11. 会社ごとの数字 `dayMetrics` を1回だけ計算する(純資産など)。この処理は束 A の A0 が作る(PM 決定)。週間ランキング(`weekly.onDay`)・決算・`DayClose.companies` は、すべてこの値を使う。10番までに払った報酬・寄付などの `shiftBase` は、この前に済ませる
12. 週間ランキング(`weekly.onDay`)
13. 産業の月の処理(今のまま)
14. 決算(会社ごと。`CAT_CLASS` と 11番の値で計算)
15. 路線の数字のまとめと `onDayClosed(close)`(A が DB に書く)

純資産を計算している所は、今は 3番(`endOfDay` の中の `updateCreditAndStock`)・4番(政府の区分け)・14番(決算)にもある。v3 では 11番の値をそろえて使い、3番と4番は前日の 11番の値を使う(1日に何度も全部の資産を数えない)。

## 7. 共有ファイルの足し方

- `src/shared/protocol.ts`(束 D が持つ): 各束は自分の型を新しいファイル `src/shared/protocol/<名前>.ts`(例 `protocol/goals.ts`)に書く。`protocol.ts` には、D1 で作る束ごとの区切り(`// --- 束 J ---`)の中に、型の読み込みと、`Cmd`・`ServerMsg` の合併型に足す1行だけを書く。PR には「通信を変えた」と書く。
- `server/db/schema.ts`(束 A が持つ): 手順は足すだけで、取り込んだ手順は書き換えない。手順の番号は、develop-v3 に取り込む直前に最新に合わせて付け直す(取り込むとすぐ自宅に入り「済んだ手順」になるため)。列の追加も手順1つにし、6列の決まりに従う。
- 文(`src/shared/i18n/<言語>/ui.ts`・`rules.ts`): MULTI_AGENT の決まりどおり、関連するキーの近くに足す。v3 の新しい画面のキーは、D1 で作る束ごとの見出しの下に足す(末尾には足さない)。日本語は JAPANESE_RULES の手順で決め、試作の文を正本にしない。
- 用語: 試作の日本語の直しで決めた言葉を使う(例: 大型建設事業、スタジアム、開業支援、踏切事故、遅延の原因、称号「純資産10億円」「純資産100億円」)。「遅れ」と「遅延」は、束 I が JAPANESE_RULES の手順で決めた: 項目名・見出しは「遅延」「遅延の原因」、文の中では「遅れ」(I-crossing-passengers.md 5.7)。

## 8. つないでいない会社の扱い

| 場面 | 決まり |
|---|---|
| 守られる期間 | 最後のログインから14日(企画書5・TOWN_GROWTH_DESIGN)。サーバーがつないだときと1日の締めの前に `sim.setLastLogin(id, day)` で渡す(この呼び出しは H3。起動したときに全アカウント分を渡すのは A4。PM 決定)。`day` は現実の日付から求めた日の番号で、今の時刻はサーバーが渡す(シミュレーションは現実の時刻を読まない)。最後のログインは `world.sav` に入れる。守るかどうかは `sim.isProtected(id, day)` の1か所で決める |
| 1日の締めの中のつないでいる会社 | 締めの時点でつないでいる会社を入れ直す(日をまたいでつなぎっぱなしの会社を落とさない) |
| 街の寂れ(H) | 守られている会社だけが運んでいた街は、その日を数えない |
| 産業の30日(G) | 出資した会社が守られている日は数えない |
| 目標の判定(J) | 出来事で決まる目標(6・7・8・10〜14・16)は、つないでいるかに関係なく判定する。作ったとき・読み込んだときに決まる目標(1・4・9・15)は、そのときに判定する(9・15 は 11番の純資産で毎日も見る)。1日の数字で決まる目標(2・3・5)は、つないでいる日だけ(つないでいない会社は止まっているため) |
| 工事(再開発・大型建設事業・出資) | つないでいなくても進む(払い済みのため) |
| 10分ごとの支払い(E) | つないでいない会社は止まっているので払わない(今の締めと同じ) |
| 大型建設事業の維持費 | つないでいない日は取らない(`stalled` は立てず、効果は止めない) |

## 9. 成果物の置き場所

設計書は `docs/design/v3/` に置く。要件(V3_REQUIREMENTS.md)の「`docs/v3-design/束名.md`」は、この PR で直した。

## 10. 束ごとの直し一覧

各束の担当は、自分の欄だけを読めば直せる。(a) はこの約束に合わせる直し、(b) は設計書の第三者レビューの指摘でまだ直っていないもの、(c) は 2027-01-01 のユーザー決定で、その束に関わるもの。取り込み済みの B・F・K は、直しの PR を出す。

### A 土台と DB(PR #392)

(a) この約束に合わせる
1. `sim.records` の容量を 1.2 の決まり(`enabled`、50,000件、1,000件で捨てるのはやめる)にする。
2. 起動の順番を 1.2 の「作る → enabled → 更新 → 保存 → 取り出し → つなぎを受け付ける」にする。
3. `RecordEvent` の種類を `money`・`goal`・`scenario`・`townNews` の4つにする。`townDay` と決算は 1.4 の `DayClose` で受ける。economy.ts は触らない(A3 の「economy.ts に1行」をやめる)。
4. `MONEY_ENTRY.ENTRY_KIND` の一覧を 2.3 の表に置き換える。`COUNTERPART_ID`・`NOTE_TEXT` は `Company.detail` の `opts` から入る。
5. `GOAL_ACHIEVEMENT` とは別に、シナリオの完了を書く場所(`SCENARIO_COMPLETION` か、同じ表の種類の列)を決める。
6. `DayClose.companies` の現金と純資産は、6章の11番の値を使う(`COMPANY_DAY` の食い違いをなくす)。
7. `onFiscalClose` の廃止に合わせて、`history.test.ts`・`main.ts:613`・`economy.test.ts:327` を直す。
8. schema.ts の手順の番号を、取り込む直前に付け直す決まりを書く。
9. `server/index.ts` の順番を 5.3(A0 → A1 → B1 → K-1 → A2 → H3 → A4)に直す。A2 の「重なりなし」は直す。
9a. 新しい PR「A0」(土台の骨組み)を作り、前提なしで最初に出す: `sim.bus` と `events.ts`、`sim.records` の骨組み(`enabled`・上限 50,000 件・DB がなければ `drain()` で捨てるだけ)、`Company.ledger` と `Company.detail` の口(E1 までは `records` に積むだけ)、`usage.lastDay` の置き場、1日の締めの15段の枠と11番の `dayMetrics`、`DayClose` の型、締めの順番を確かめる PT。A4 は DB への書き込み・起動の順番の中身・起動したときの全アカウント分の `setLastLogin`・グラフの期間にし、H3 と A2 のあとに出す(PM 決定)。
10. `sim.bus` の登録の場所を A0 で `Simulation` のコンストラクタに作る。
11. `sim.setLastLogin` に渡す値を `server/usage.ts` の `lastAt` から取る口(8章)。

(b) レビューの指摘
12. 行数の照合をトランザクションの中で行い、合わなければ throw して ROLLBACK する(印 `META.MERGED_V2_DB` が先に書かれないように)。
13. `rivalines.db` がなく、置き書き・`*.before-merge`・`world.sav` のどれかがあるときは止める。NOTE の古い文面も置き書きとして認める。
14. 次のアカウント番号は `accounts.nextid` ではなく、今の `META` の `next_id` をそのまま使う。ファイルは消すだけ。企画書25(V3_PLAN.md:536、563)の書き方も直す。
15. 古い chat.db・history.db が壊れていたら `.broken` に名前を変えて飛ばし、アカウントだけ写す(止めるのはアカウントのときだけ)。
16. コミットのあと、名前を変える前に落ちたときは、印に写した元の値を持たせ、一致すれば名前を変える所から続ける。
17. ATTACH はトランザクションの前に行い、COMMIT のあとに DETACH する。`SELECT *` ではなく列名を並べる。
18. `usage.ts` の `Day` の `sources`・`hourVisits`・`hourPeak` は子のテーブルか JSON の列にする。`PLAY_MS` は今は秒(`playSec`)。
19. 経営の画面で10期より古い決算を DB から出す通信を定義する。
20. A1 の触るファイルに `server/adminUi/admin.js`(170・351・435行)と `auditLog.ts` を足す。
21. 企画書25の試験「DB がなくても目標・返金・街の成長が今と同じに動く」の PT を足す。
22. 1つの接続を全員で使う: 閉じるのは db.ts が最後に1回、`transaction()` を入れ子にしない決まりか SAVEPOINT と、その PT。写しは `lockFolder` のあと。
23. 消す期限: `ACCOUNT_USAGE` はアカウントがある間は残す。`FINANCIAL_REPORT` は古い期も見られる範囲を書く。
24. 通報: 利用停止も「対応済み」にする。退会した人の通報の `REPORTER_NAME` は消す(名前を残さない)。通報は1年で消す(ユーザー決定)。プライバシーポリシーに書く。
25. 6列の埋め方: 更新時刻も元の日時にし、消した印が元にあれば削除フラグを1にする。
26. `backup.sh` の除外の正規表現(30行)に `.before-merge` を足し、`rivalines.db` が控えにないときは失敗にする。
27. 「ディスク待ちは1秒に1回まで」はまとめ書きの対象に絞る。利用の集計は30秒ごとに変わった行だけ書く。
28. `companyHistory` の「N日」が日の範囲か行の数かを決め、1回の接続で問い合わせられる回数の上限を書く。
29. A5: 書く順番を「build → 控え → `dc stop server` → 写す → up」に。`v3-data` は compose のラベルを付けて `docker volume create` で作る。VPS の `rivalines-v2-data` は名前のまま1つにまとめる、と自宅との違いを書く。
30. PT・IT に足す: 古い段階の DB から写す(accounts.db の段階1・2、history.db の段階1、chat.db の段階1)、accounts.json だけのフォルダ、壊れた `rivalines.db` で分かるエラーを出して止まる、置き書きがあって DB がないと止まる、名前を変える前に落ちた場合、`USAGE_REPORT_SENT_DAY` があれば朝のまとめを送り直さない、`user_version` が新しすぎるファイル。
31. `ENV_NAME` の `next` の分岐を消すなら、`editions(preview)`(index.ts:60、releaseNews.ts:912)、`main.ts:775`、`/api/status` の `accountsFollowed` も対象に入れる。

(c) ユーザー決定
32. 書き戻しの道具(`accountsExport.ts`)はなくす(決定済み)。`.before-merge` は時間がたつと古くなり、戻す元には使えないことを書く。
33. 自宅の古いボリューム(`v2-data`・`multi-data`・`next-data`・`multi-shared`)は、消す前にユーザーの許可を取る、と書く。

### B なくすもの(取り込み済みの設計。直しの PR を出す)

(a) この約束に合わせる
1. 返金は `earn('refund', …)` で入れる。分類 `refund` の印は 2.2(1日・決算・資産のどれにも入れず、`shiftBase` で消す)。
2. 明細は `Company.detail('refund_rival' | 'refund_rights' | 'refund_consult', …)` で書く。`onMoneyDetail` は作らない。
3. 更新は 1.2 の起動の順番(records を有効にしてから更新し、保存してから取り出す)で行う。
4. 知らせは 3章の使い分け: v3 への更新のお知らせは `Company.notices`(`CompanyNotice`)で、窓は束 D の部品。束 C の古い駅の置き換えだけの会社にも、お知らせを作る(返金が0でも)。
5. 束 J が設計書で使っている `v3Notice`・`weekly.offset` は、B の `Company.notices`・`Weekly.shiftBase(id, dNw)` のこと。B の設計書にこの名前を書いておく。
6. 済んだ印は種類ごと(`v3Rivals`・`v3Rights`・`v3Consult`・`v3Goals`、束 C の `v3Stations`、束 E の `v3Money`・`v3Assets`)。
6a. `CompanyNotice` に束 E の項目を足す: `training?: number`(受け継がなかった研修の段階)、`assetFix?: { before, after }`(建設費の二重計上の直しの前と後の純資産)。B-removals.md 3.4 に反映した。
6b. `CompanyNotice` は `kind: 'v3-upgrade' | 'event'` の合併型にし、`'event'` は `ev: CompanyEvent` を持つ(3章)。画面へは新しいメッセージ `notices` で送る。B-removals.md 3.4 に反映した。
6c. B1 は束 A の A0 のあとに、起動の順番の形(records を有効 → 更新 → 保存 → `drain()`)を作る。DB に関わる中身は A4 で入る。B2〜B4 は A0 の `Company.detail` を使う。B-removals.md 3.1・9章に反映した。
6d. 済んだ印 `SimState.upgrades` に `v3Money`・`v3Assets`(束 E)を足し、新しいワールドでも立てる。4章の表の `simulation.ts` の行は「`applyV3Upgrade` は `loadWorld` から呼ぶ」(3.1 に合わせる)。B-removals.md に反映した。

(b) レビューの指摘
- 直っていない指摘はない(#386 の追加コミットで反映済み)。

(c) ユーザー決定
7. 利用規約(`public/terms.html:29`、`terms.en.html:30`)の競売の記述を直す。
8. 競売・買収に触れた過去のニュース記事とリリースノートも消す(過去の記事からも外す)。消す対象(ニュースの保存先、`releaseNews.ts` の該当の記事)と方法を書く。`CHANGELOG.md` は開発の記録なので残す(プレイヤーが読む面ではないため)。

### C 絵(PR #387)

(a) この約束に合わせる
1. 本社・大型建設事業・工事中の囲い・出資の段階の設備は、チャンクに描いて `markDirty` する(4.3)。「産業と出資の設備は別の層」「本社の層」はやめる。
2. 本社は `map.structures` の `kind: 'hq'`。看板の会社の色はチャンクに焼き込み、会社の色が変わったら `markDirty`。
3. 工事中の印は 4.2 の表(`Structure.state`・`District.state`・G の工事の印)。`map.construction` は使わない。
4. ターミナル駅は駅の上に重ねる飾りの部品(大きさは駅から)。
5. 遮断機・警報灯・信号の灯り・待っている人は毎コマの Sprite の層。Sprite を使い回す仕組み(`nextSprite` と同じ形)を書く。
6. プロフィールの絵の形を束 D とそろえる(`src/client/assets/profile-icons.webp`、1枚 64×64 の2倍、AI 会社の絵は D の `AI_ICON`)。
7. 束 G の貨物列車の絵を束 C に入れる。
8. 古い駅の置き換えのお知らせは、束 B の `CompanyNotice`(`kind: 'v3-upgrade'`)に項目を足す。済んだ印は `v3Stations`。置き換える場所は `transitStore.restore` の側。

(b) レビューの指摘
9. 道路の部品の重ね方: 縁石・歩道・車道・印を層ごとに描く今の `roadBase`(drawTile.ts:70-182)に合わせ、部品を「下地・舗装・印」の層に分けて層の順に描くか、腕を中心の四角の外から始める。一方通行の矢印、中央線(腕2本以下・両方向)、横断歩道(腕3本以上)の部品を足す。世界の座標に合わせた舗装の模様(`asphaltPiece`)を残すか決める。
10. `lodCellColor` を使うのは LOD>0 で、解像度 0.5 ではない(chunkRenderer.ts:440、283)。スマホの 1.5 倍(`pickResolution`)を書く。
11. 新しく建てる駅は 100 以上に限る(`server/ai.ts:490` の `design: 0`、`stations.ts:139・187・203` を直す)。PT に足す。
12. 施設4種は、`facilitySprites.json` の各10デザイン×S・M・L をデザイン番号のまま描く。このファイルは `facilityPicker.ts:52`・`infoPanel.ts:238` が使うので消さない(片付けの対象から外す)。
13. 車庫: 小屋(8方向、長さ・幅の3種、中と壁、種類ごとの屋根の色と選んだときのオレンジ。transitLayer.ts:1208-1260)、小屋が置けないときの箱の車庫(776-797)、車両センターの事務所と車止め(drawCenter 1168-1194)を入れる。
14. チャンクの外に描く物は `frontOverlay` の前後の計算に入れる。PR 5 の触るファイルに `transitLayer.ts`・`frontOverlay.ts` を足す。
15. 負荷の測り方: チャンク1枚を描く合計時間と画面が埋まるまでの時間を数える `PerfStat` を試作の PR で足す。解像度を決めてから測る。アトラスを展開したメモリは `PHONE_VIEW_BUDGET` と別に数える。8MB が差し引きの量か増える量かを書く。
16. 今の仕組みの説明を直す: 静止物の描き直しは約1秒ごと(transitLayer.ts:598)、坂は低い側から上る向きだけで4方向×道路と線路、トンネルの入口は東と南の2面で地下鉄の入口でも使う、水面に動きはない、建物の夜の窓の明かりはない。
17. 草の質感を繰り返しの模様にすると継ぎ目が見えるおそれがあることを書く。
18. 大きなアトラスは読み込みのときに `decode()` で展開を済ませる。
19. 重なりの注意: PR 1 は束 M の `watch/main.ts` を触る。`transitLayer.ts` は束 F と PR 1 も触る。`chunkRenderer.ts` は束 M も引数を足す。
20. PR 2(道路・線路・地面の試作)は PR 1 を待たずに並行にする。触るファイルに `main.ts`(束 D)と `watch/main.ts` を足す。
21. 束 G・J の敷地は決まっている(農場・食品工場・森林・製材所 3×3、漁港 2×2、展望タワー 2×2、スタジアム 4×4)。「決まるまで始めない」を、決まった値を書く形にする。
22. リニアの置き場所を `trainDesigns.json` か `maglevDesigns.json` のどちらかにそろえる。
23. 産業の絵の数を数え直す(鉄鉱山20・製鋼所20・工場10・新しい5種×10=100。設計の「合計90」は誤り)。
24. PT に、夜の色が付く層の一覧を確かめる構造のテストを足す。
25. 夜の色付けを前倒しするとき、枝の `Daylight`(a9fd52d)からライトの部分(`lampLevel`・vehicleLamps.ts)を切り離す。色を付ける層は、地図全体の Container にまとめて付けるか、層を登録する決まりにする(あとから足す層の付け忘れを防ぐ)。
26. 「今の地形に斜めの面がない」ので、企画書16の「斜面の向きごとの部品」は坂と崖の壁として描く、と書く。

(c) ユーザー決定
27. 夜の色付けの方法の変更を、束 C の最初の PR に前倒しする。
28. バス停の屋根は会社の色にする(今は決まった青)。
29. プロフィールの絵の題材は、企画書23の「ゲームに出てくる物(バス・電車・リニア・飛行機・駅・街並み)」にする(設計の「動物・図形」はやめる)。
30. iPhone での測定は ST でユーザーが行う(試作の段階では頼まない)。

### D 画面の再編(PR #393)

(a) この約束に合わせる
1. 本社を施設の1種類(`FACILITY_SPECS.hq`)にせず、`map.structures` の `kind: 'hq'` に持つ(4.1)。`structures.ts` は D6 で作る。`isBusiness` の印はやめる。
2. 本社の分類 `hq` と資産 `hqAsset`(2.2)。明細は `hq_build`・`hq_rebuild`・`hq_move`。
3. 本社の支払いは E1 のあとに economy.ts に関数を足すだけにする(5.3。`hq` の分類は E1 が表に入れる)。
4. `notify` と `CompanyNotice` の窓、`frame.ev` を受け取って `notify` で出すことを 3章に合わせて書く。束 B の返金のお知らせも、この窓で出す。
5. protocol.ts の束ごとの区切りと、i18n の束ごとの見出しを D1 で作る(7章)。
6. `structures` のメッセージの受け取り(`main.ts`。受け取った `ver` を `map.structureVer` に入れる)と、`replicate.ts` の `Client` の `structuresVer` を書く。

(b) レビューの指摘
7. 8.1 の移し先の表を試作「経営まとめ」と企画書9に合わせる: 株価・格付け・資産評価は「お金」の資金の欄。「企業価値」はプレイヤーの会社の項目ではない。
8. 表に入っていない項目を足す: 時価総額、融資の上限と年利、株価の推移のグラフ、直近の収支の棒グラフ、分類ごとの今日と累計の表、法人税率、研修レベルとその効果(なし、束 E)、「買収できる他社の施設」の表(施設のタブに残し、来場者の列も残す)。
9. 経営分析の行を直す: 不動産収入は沿線開発の表の停留所ごとの列、沿線開発の出どころは経営分析、停留所の表に路線数と不動産収入/日、路線の表に種類の列、上の集計の2行の行き先。
10. 統計の項目の行き先: 上の集計(街・停留所・車両の数、輸送人数、乗換人数)、評価が最低で開発できない表示、使われていない停留所と運ばない車両の警告(概要の「見直したほうがよいこと」へ)、街の一覧の停留所数と待ち人数の列。
11. スマホでタブを横にスクロールできること(R-21)を書き、IT に足す。
12. `#releaseBtn`・`#help` の操作の説明・地下鉄の窓の `#ugBtn`・`#clock` の行き先。信号の道具は鉄道と地下鉄の2か所にあるので `toolGroups` に地下の印を持たせる。
13. チャットの位置を試作に合わせる(パソコンは帯の左端、時計は右端。スマホは左上)。
14. プロフィールに本社の場所を出し、押すと地図が移動する(企画書23)。
15. `PanelId` に `profile` を足し、プロフィールに束 J の達成の記録・称号・寄付の称号を差し込めるようにする。
16. `registerColumn` の表に `rank.town`(束 H の出資した会社)、買える施設の表、ランキングの残りのタブを足す。
17. `NavTarget` に車両(動くものを追う)を足す(束 E の大規模修繕)。
18. `SectionDef` は一度作って値だけ直す `update` の形にし、入力が描き直しで消えないようにする。`PanelCtx` の中身を書く。
19. 誰が作るか: 「その他」の「ホーム画面に追加」は束 D の PR で足す(束 K の設計どおり)。政府の画面の4タブの入れ物は D、中身の3タブは J が登録する。目標の窓の入れ物は D、中身(`goalsPanel.ts`)は J が登録する。
20. 地図の表示の切り替え(束 I の車両の遅れ、束 J の過疎地の印)を置く場所を作る。`registerToolRow` で足した段がスマホの建設の一覧にも出ることを書く。新しい道具の種類(`Tool` の型と `RECT`・`BUILD` の表)を足す方法を書く。束 G の貨物の売上は「路線と停留所」にも出す。束 B の返金は「お金」の表に「特別な入金」として出す。
21. D2 で「メニュー」と toolbar.ts をなくすと D4 までのあいだ開けない画面が出るので、D2 と D3 を1つの PR にし、古い画面は D4 まで「その他」に仮に置く(12章の PM 判断)。
22. D4 の前提は「束 B の B4(R-17 の前半)のあと」に直す。D6 の前提に束 A の R-56(明細の区分)を足す。
23. PT に足す: `registerColumn`・`registerTodo` の並び(多くても8件)、小窓の位置の覚え方と画面の中へ戻す処理、AI 会社の絵の表、AI 会社が本社を建てること。IT に足す: 「見直したほうがよいこと」を押して移る、スマホのタブの横スクロールと行を押して開く、I キーと F キーで開き閉じ。

(c) ユーザー決定
24. 本社の支払いは損益・決算・週間の費用に数えない。払った額をそのまま資産に数え(値下がりなし)、建てても純資産は変わらない。建て替え・移転では古い分を資産から外す(2.2)。
25. AI 会社は最初の路線のあとに事務所だけ建てる。建て替えはしない。
26. 本社は撤去の道具では消せない(設計どおり)。

### E 従業員とお金(PR #394)

(a) この約束に合わせる
1. `CAT_CLASS`(2.1)を E1 で入れ、1日の損益・決算・`profitTotalOf`・`infra`・`assetValue` をこの表から計算する。今の全分類で v2 と同じ値になる PT。
2. 新しい分類 `repair`・`reserve`(2.2)と、積立金の `reserve`・`payFromReserve`。決算の費用に修繕費が入る(`closeFiscalYear` の決め打ちをやめるので漏れない)。
3. `onMoney` は作らず、`Company.detail` と 2.3 の明細の種類を使う。`Company.ledger` を `Simulation` が付ける(1.3)。
4. E4 から transit.ts の `onFare` の変更を外す。G-4 が5番目の引数 `freight` を足したあとに、E4 で分類を分ける。E4 の前提に G-4 を書く。
5. `facilityDailyCost(f)` を `moneyRates.ts` で公開する(J の目標5が使う)。
6. 物件を売り買いしたら `facilityTraded` を出す。
7. 1日の締めの順番は 6章の1・2・9番。区切りと締めが同じ tick のときは区切りを先に。
8. 本社・大型建設事業は `map.structures` なので、修繕の対象には入らない(4.1)。
9. economy.ts を触る順番は 5.3。E1 は B の B2〜B4 の設計のあと。E2 は B2 と同じ `finance.ts` を触るので B2 のあと。fleet.ts は G-4 のあと。

(b) レビューの指摘
10. 施設の来客の売上を、売買の `facilityVer++` でも作り直す(買った直後から買った会社に入る)。施設ごとの記録(`f.dayIncome`・`f.income`、`sim.facilityEarn` は replicate.ts:327 で使用)の更新の仕方を書く。
11. 研修の段階は信用の評価にも使われている(rating.ts:56・172、simulation.ts:67 `staffQuality`)。段階をなくしたときの重みの付け直しを書く。
12. 広告費は今は採用したときしかかからない(economy.ts:396-399)。自動の採用を「入」にしている会社が補充しているときだけ広告費を払う。
13. 更新日の不足分は「前の締めから読み込んだ時刻まで」の分。その日が更新日だと見分ける方法(束 B の済んだ印 `v3Money` を足す)を書く。新しいワールドの最初の日と、途中で入った会社には、まとめ払いをしない。
14. 1日の端数は `carry` を持たず、区切りの番号 k から floor(日額×(k+1)/144) − floor(日額×k/144) を払う。「1円単位でそろう」は休んでいる車両の扱いが変わるので、要件どおり「ほぼ同じ」にする。
15. 名前と記述をコードに合わせる: 定数 `TICKS_PER_DAY`(simulation.ts)と `DAY_TICKS`(types.ts)、止まっている会社は `online` の Set、コンサル料と子会社の利益は束 B でなくなる。
16. 国策の運行費の倍率と施設の `visitorMul` は、締めで次の日の国策(`policyOfDay(seed, ended+1)`)から決める。
17. 給料・利息・広告費は区切りごとに今の値から計算する。運行費の `costMul` と `govRunMul` も区切りのときに掛ける。
18. 日中に建てた施設の `walkRate` を建てたときに作るか、次の締めからにするかを決めて書く。施設の値段の変更も同じ。
19. ログアウト中に締めを迎えた会社の `today` の扱いを決める。
20. 建て替えの代金は、車両は `vehicle`、駅・施設は `build`(2.3)。`buildMul` が掛かることを書く。
21. `built`・`cond` を引き継ぐ箇所: 休みに入る・出る所(serviceOps.ts:270・394)、分割と併結(trainOps.ts)、街が建てる施設。物件を買ったとき `built` を戻すか、売ったとき売った会社の `repairs` から消すことを書く。
22. 研修の値段と効果: 早送りの試験で、段階5と段階0の比較のほかに全体の水準も測る。consult.ts:109 の研修の助言(束 B で advice.ts)も直す。
23. AI 会社: 採用の判断は `s.project` の確認(ai.ts:181)より前に置く。お金が足りないときの修繕と、研修をしない会社の腕を決める。AI 会社も自動の採用の切り替えを使う。
24. `built`・`cond` は送る構造の `PRIVATE` にする(配信の量を増やさない)。
25. PT・IT に足す: 全部の会社 ID(ID なし・125 の倍数を含む)で1日144回、更新日のまとめ払い、国策の倍率の日付、決算で修繕費が引かれる、積立金が利益にも法人税にも入らない、信用の評価の従業員の点数、休みや分割で `built` が残る、古いセーブで自動の採用の切り替えが入る、`loadtest.ts` の測定。

(c) ユーザー決定
26. 大規模修繕で修繕を選んだら、毎日の修繕費は新品の額に戻す(修繕した日を `repairedAt` に持ち、古さの倍率はそこから数える)。
27. 古いセーブの建てた日は、一度に大規模修繕が来ないように散らす(会社と物の ID から決まった値でずらす)。
28. 自動の採用は切り替えで残す。採用予算が0円でない会社は「入」で始める。
29. 研修の段階は受け継がない。読み捨てたことは、束 B の v3 への更新のお知らせで伝える。

### F 車両センター(取り込み済みの設計。直しの PR を出す)

(a) この約束に合わせる
1. 撤去で街の建物を消したら `buildingDemolished` を出す(束 H が人口の扱いを決める)。
2. 整地・撤去の明細は `Company.detail('terraform' | 'demolish', …)`。分類は `build`。
3. 車両センターの線路も `connectRail` を通すので、踏切ができれば `map.onCrossing` のフックで `crossingAdded` が出る(5.1)。F は自分で出さない。

(b) レビューの指摘
- 直っていない指摘はない(#385 の追加コミットで反映済み)。

(c) ユーザー決定
- 関わる決定はない(自社の施設・売りに出ている施設・産業の敷地を断ることは反映済み)。

### G 貨物と産業(PR #390)

(a) この約束に合わせる
1. 荷を下ろしたら `cargoDelivered`(会社と行き先を含む、5.1)を出す。`onTownCargo` は作らない。目標6・7・10は J がこれで判定する。
2. 出資の工事が完成したら `investStage` を出す。`Industry.funders`・`tier` はそのまま持つ。
3. `CHAINS`(5.2 の形。1つの段に複数の原料)を `industry/chains.ts` に作る。
4. `townSupply`(直近30日に届いた量の割合。届いた量の記録は G が持つ)と `consumeWood` を用意する。`towns.ts` は触らない(食品の効果と木材の行は H の PR で足す)。
5. `onFare` の5番目の引数 `freight?: boolean` を G-4 で足す。呼び出し元は industries.ts:213(true)、motion.ts:153、passengerFlow.ts:196、受け手は simulation.ts:214、テストの industry.test.ts:186・295。
6. `trainOps.ts` を触るのは束 G だけ(5.3)。分割で `freight` の配列を新しく作り、`loadB` を積み荷に合わせて計算し直す(trainOps.ts:48-59)。
7. 出資の分類 `invest`、明細 `invest_industry`。economy.ts は E1 のあとに関数を足すだけにする(5.3。`invest` は E1 が表に入れる)。
8. 産業の30日の判定で、出資した会社が守られている日は数えない(8章)。
9. 1日の締めの6番に入る。
10. 型の名前は `CargoKey`。

(b) レビューの指摘
11. サーバーの命令のバス停だけの制限を外す: `server/commands/route.ts:35`、断るときの文(170行)、`transit.ts:501` の既定の車種(鉄道の路線では貨物列車)、`routePanel.ts:189` の「＋貨物」の `data-kind="road"` の決め打ち。
12. 漁港の判定 `heightAt <= SEA_LEVEL` は川と湖も拾う(bigTerrain.ts:128)。海と分ける条件を足す。
13. 今のワールドに置くとき、鉄の流れの実際の位置と比べる(置き方をもう一度計算し直さない)。restore で産業の場所を移すとき、貨物列車の駅も見る(industries.ts:284)。
14. 公開サーバーのセーブには `industry` がなく、鉄の流れも新しい種類も `ensureAll` で一度に置かれる。この場合の古いセーブを読むテストを足す。
15. 「v2 のセーブ」を「公開中の v2.x の版のセーブ(IndustrySave v1)」と書き分ける。
16. 木材の1回の `tryPlaceHouse` はゲーム全体の乱数を余分に使う。H の PR で入れるときに乱数の流れを分ける、と H に渡す。
17. 依存の書き漏れ: R-06 の対象ファイル `fleet.ts`・`routing.ts`、束 A の明細の書き手に G を足す、束 C の貨物列車の絵。
18. `loadtest.ts` に貨物の路線を作る場面を足す。
19. PT に足す: 分割したあと配列を共有しない、漁港が川沿いにできない、サーバーの命令で駅の貨物の路線を作れる、乗客の運賃は `freight=false`、v2 のセーブを読み直しても v3 の産業が移らない。
20. R-67 で、INDUSTRY.md の「政府の国策との連動」(フェーズ3)と未実装の2項目(人口の伸びを下げる、貨物の便の優先度)の扱いを決めて書く。
21. 企画書1の「作らないもの」に AI 会社の貨物はない。設計の根拠の書き方を直す(下の (c) の決定で、AI 会社は貨物を走らせる)。

(c) ユーザー決定
22. AI 会社に貨物の路線を走らせる(新しい判断を作る)。束 G に入れるか新しい担当にするかは PM が決める。G の設計書には、AI が使う問い合わせ(どの産業からどこへ運べるか)を書く。

### H 街(PR #388)

(a) この約束に合わせる
1. `townTierUp`・`townFirstService`・`redevelopmentDone` を出す(5.1)。`onRedevDone` は作らない。
2. `townOfTile`・`servedBy`・`isDeclining` を用意する(5.2)。`servedBy` のために、街ごとに会社ごとの最後に運んだ日を持つ。`decline.served` の意味(人数が `SERVED_MIN` 以上の日があった)と「一度でも便が通った」を分ける。
3. `cargoDelivered` を受けて街の記録に足す(`noteTownCargo` は作らない)。
4. 食品の効果(`isDeclining` の中で `townSupply` を読み、寂れ始めるまでの日数を延ばし、減り方を半分にする)と、木材の1行(`growTown` で `consumeWood`)を H の PR に入れる。木材の家の乱数は別の流れにする。
5. `buildingDemolished` を受け、撤去で減った人口を「会社が建てたもので減った人口」として扱う(企画書20)。最低人口を下回ってもよいかを決めて書く。
6. `TOWN_DAY` は `DayClose.towns` で渡す。ニュースは `records` の `townNews` に `townId` を付けて入れる。
7. 再開発の分類 `invest`、明細 `invest_redevelopment`。economy.ts は E1 のあとに関数を足すだけにする(5.3。`invest` は E1 が表に入れる)。
8. `sim.setLastLogin`・`isProtected`(8章)と、会社がつないだとき・締めの前の呼び出しを H3 で入れ(起動したときの全アカウント分は A4)、`server/index.ts` の順番は 5.3。最後のログインの初期値は `server/usage.ts` の `lastAt` から取る。
9. 1日の締めの中のつないでいる会社を入れ直す(8章)。
10. 1日の締めの7番。道路の直しも7番の中。
11. 再開発の工事中は `District.state = 'building'`、囲いは地区の外周(束 C)。
12. ニュースの種類と移動は、束 I の `kind: 'accident'` と束 D の `navigate` にそろえる。
13. `map.structures` を `surfaceBuildingAt` の層に載せる約束(4.1)。14節の「施設・産業が見つかるか」は閉じる(施設は `FACILITY_TILE`、産業は `industryTiles` で見つかる)。

(b) レビューの指摘
14. 段階を上げるときに `t.mul = fromMul` を入れる。締めの中の順番(記録 → 段階 → 倍率 → 寂れ)を書く(town.ts:62、towns.ts:269)。
15. 人口が小数になる。丸めずに出している所(main.ts:953、watch/main.ts:210、statsPanel.ts:104、infoPanel.ts:726)を直す箇所に挙げるか、倍率の刻み方を決める。数え直した人口と合うかのテストに誤差の幅。
16. 4節の `isFree` の案は効かない(`map.owner` は建物のマスにしか入らない)。ほかの街の範囲の中や中心の近くには道路も建物も置かない、という別の決まりにする。
17. 寂れている間(`isDeclining` が true の間)は `growTown` と地区の建て替えを止める。
18. 再開発を地区の仕組みに載せる部分を直す: 完成は軒数ではなく30日、進むのは最初の1つだけ(towns.ts:360)、地区のニュースとの二重、`pop < max × 1.05` の上限(towns.ts:362)、商店街は低い建物を建て替えない(districts.ts:113)、駅前に置くときの2マスの間隔と道路8マス以上の条件。
19. クライアントへの街の送り方: 街の一覧は数が変わったときしか送られない(replicate.ts:366)。変わった街を送る方法と、送らない項目(`log`・`decline`)を決める。
20. 「最後のログインはどこにも残っていない」は誤り(`server/usage.ts` の `lastAt`)。
21. `townRadius` に置き換える所に `hospital.ts:13` を足す。
22. `decline` を作らない話と `served` の初期値の食い違いを直す。新しい街の `served` の立て方を「一度でも便が通った」に合わせる。
23. 村から街に上がった直後に最低人口を下回るときの扱いを書く。1日1%の上限が外側の建物1軒の人口より小さいときの候補の選び方を書く。
24. 道路: 段階が上がったら大通りを先に延ばす(企画書30)。古い道路と並ぶかの確かめを3マス以上にする。村の路地「2〜4マス」と「3マス未満の行き止まりは引かない」の矛盾を決める。
25. 決定性: 毎日のくじの乱数の流れ、区画ごとに回すときの位置(日の番号から)、段階を上げる街の同点のときの順(街の番号)。再起動したその日は守られる側に寄ることを書く。
26. 会社が工事中に消えたときの扱い(完成した物は残す)。
27. `tryPlanRoad` の次に引く位置を覚えておく(負荷)。
28. テストに足す: 同じワールドで運んだ村と運ばない村、貨物を届けた街と届けない街の比較、範囲が30日かけて広がる、停留所をすべてなくした街、運ばれた日で `streak` が0に戻る、寂れのニュースが1度だけ、大通りが進めないとき1マスずらす、施設に面した道路が残る、再開発の工事中に囲いの絵が出る。

(c) ユーザー決定
29. 街の道路は会社の線路を横切ってよい。横切るところは踏切になり、`connect` の中の `map.onCrossing` のフックで `crossingAdded` が出る(5.1。H は自分で出さない)。
30. 村は再開発を頼めない(設計どおり、PR で一言確かめる扱いのまま)。

### I 踏切と乗客(PR #396)

(a) この約束に合わせる
1. `frame.ev` の型 `CompanyEvent` を `protocol/events.ts` に作る。出来事は `sim.companyEvents` に入れ、サーバーが `frame.ev` か `notices` に振り分ける(1.5・3章)。
2. 踏切事故で `crossingAccident` を出し、遅れの記録と大きな遅れの知らせは I の中で行う。明細 `crossing_accident` は `Company.detail` で直接入れる。
3. `GameMap.onCrossing` のフックを足し、`roads.ts` の `connect` と `rails.ts` の `connectRail` が踏切を作ったときに呼ぶ。`Simulation` が `bus.emit('crossingAdded', …)` につなぐ(5.1)。`crossingAdded` を受けて、踏切の一覧と、走っている電車の「次の踏切」を作り直す。街の道路(束 H)と車両センター(束 F)も `connect`・`connectRail` を通るので、同じフックで出る。
3a. `sim.companyEvents` の入れ物と、サーバーが `frame.ev` か `notices` に振り分ける処理を PR 3 で作る(1.5。PM 決定)。
3b. 地図の遅延の表示: 入・切は端末に覚える(束 D の `registerMapToggle`、`rv.map.<id>`)。入にしたとき(と、入のままつなぎ直したとき)に画面がサーバーに `setDelayOverlay { on }` を送り、サーバーはその接続にだけ遅延のデータを送る(会社ごとではなく接続ごと。PM 決定)。
4. `stopDemandMul(stopId, hour, holiday)`・`registerStopMul`・`stopDayCounts`・`addWait` を公開する(5.2)。
5. `trainOps.ts` は触らない。分割・併合は `transit.ts` の包みと `releaseAll` で `resync` を呼ぶ(5.3)。
6. 乗客の時間ごとの数を混ぜる処理は、朝6時ではなく0時の締めの8番で行う(6章)。
7. 束 J が「misc の差分で通知を出す」と書いている所は、`frame.ev` を使う形に J が直す(I は型を用意するだけ)。

(b) レビューの指摘
- 束 I の設計書の第三者レビューの結果は、この文書を書いた時点で PM に届いていない。届いたら PM がこの欄に足す。

(c) ユーザー決定
8. 事故の停止はゲームの2時間(1,500 tick)。今の速さ(SPEED 0.5)で現実の約5分。
9. 渋滞の予告の通知は入れない(決定済み)。

### J 目標と均衡(PR #395)

(a) この約束に合わせる
1. 受け取る名前を 5章に合わせる: `onCargoDelivered` → `cargoDelivered`、`onInvestmentStage` → `investStage`、`onTownTierUp` → `townTierUp`、`onFirstService` → `townFirstService`、`onRedevelopmentDone` → `redevelopmentDone`、`extraStopMul` → `registerStopMul`、`facilityUpkeep` → E の `facilityDailyCost`、`onGoal` → `records` の `goal`、`weekly.offset` → `Weekly.shiftBase`、`v3Notice` → `Company.notices`。
2. 大型建設事業は `map.structures` の `kind: 'landmark'`(4.1)。`map.construction` は使わない。工事中は `Structure.state`。名所の集客の口と、`removePlayer` で残す扱い。
3. 報酬の分類 `reward`(特別、2.2)、明細 `goal_reward`・`scenario_reward`。シナリオの完了は `records` の `scenario`。
4. 目標と会社への知らせは `sim.companyEvents`(`frame.ev`・`notices`)。misc の差分で通知を出す形はやめる。
5. まとめ達成は、束 B の済んだ印 `v3Goals` と入口 `applyV3Upgrade` で行う(`goals.mig` がない会社ではなく)。新しい会社は作るときに達成済みの判定を済ませた印を立てる。`paxBase` の初期値を読み込みのときに入れる。
6. コンサルの命令の削除と助言の移し先は束 B の設計(`advice.ts`・`advicePanel.ts`)に任せ、J の5章・8章から外す。
7. 画面は束 D の入れ物に登録する(目標の窓、政府の画面の3タブ、`registerOtherItem`、`registerToolRow('facility')`、ランキングの列、過疎地の印の切り替えは `registerMapToggle`。入・切は端末に覚える)。`goalsPanel.ts` と `govPanel.ts` の作り直しの記述を直す。
8. 1日の締めの4番(`govExtrasDay`)・9番(工事と維持費)・10番(目標)。11番の `dayMetrics` を使う。
9. 目標の判定のつないでいない会社の扱いは8章。出来事の目標は、つないでいなくても判定する。
10. 寄付は今の `fy.donation`・`total.donation` を使い、`fyDonated` を二重に持たない。決算の差し引きは 2.2 の決まり。
11. 補助金の分類は `subsidy`(営業収入)、明細 `subsidy_tender`・`subsidy_rural`。
12. 目標5の施設の売上: `f.dayIncome` は `endOfDay` で0に戻る(economy.ts:368-373)ので、3番より前の値を E が `DayClose` 用に残した値で読むか、E の区切りの方式の記録で読む(E と決めて書く)。
13. 目標4: 路線ごとの前日の値はセーブにないので、`route.dayRevenue > 0` を0に戻る前(15番より前)に見る。
14. `PlayerInfo` には達成数と最新の称号だけを入れ、`done` はプロフィールを開いたときに取る(misc は毎秒全員に送られる)。
15. J1 の前提に束 D の目標の窓の入れ物、J3 に B の `advicePanel` と D、J4 に D の政府のタブ、J7 に D の `registerToolRow`、J5 に H4(ニュースの場所)と I(1日の乗降)を書く。

(b) レビューの指摘
16. 称号の名前は「純資産10億円」「純資産100億円」(決定済み)。10章の「PG で検索して決める」を直す。13章の1(シナリオの中身)は決定済みなので質問から外し、R-02 の文を直す。
17. 独占権の助言は今の `TipKind` にない(consult.ts:11)。外すのは `rival` だけ。
18. 過疎地の補助の額は、特大都市・首都は対象外と書く。
19. 公募の候補から、すでにどこかの会社の路線が結んでいる組を外す。
20. 追い風の利息は束 E の10分ごとの支払い(`moneyRates`)で扱う。会社を作った直後の `buildMul`(simulation.ts:122)にも 0.7 を掛ける。
21. `townOfTile` の代わりに `Stop.townId`・`map.owner` が使えることを書く(H が `townOfTile` で包む)。
22. 目標3は資金支援(`gift-in`)や売却(`sale`)でも黒字になる。条件をどうするか書く。
23. 停留所の倍率の表を `transit.version` でも作り直す。
24. `dayMetrics` は月末の課税と還元のあと(6章の11番)。
25. シナリオ3本が最後まで進められることは J6 のあとでないと確かめられないので、J2 の IT に書く。
26. PT に足す: 新しい会社が再起動してもまとめ達成にならない、ログアウト中に起きた出来事の目標が漏れない、`paxBase` を入れる前に目標2が達成にならない、あとから作った停留所にも大型建設事業の効果が効く、すでに結ばれている組は公募に出ない、AI 会社の扱い。IT に足す: DB なしで目標とまとめ達成が動く、misc の大きさの前後。
27. 公募の補助金の額に、公募の前からある道路・線路を数えるかを決めて書く。
28. 追い風の「会社を作り直しても1回」は、ゲームに会社を作り直す機能がなく、アカウントを作り直すと新しい ID になるので防げない。規約で禁止して仕組みでは防がない、と書く(複数アカウントは規約で禁止済み)。
29. 会社がなくなっても名札に `ownerName` を残すことと、アカウントを消したときに名前を消す決まり(束 A)の関係を、4.1 のとおり書く。
30. 決めてほしいことの4・5・6は、設計で決める(5は8章の維持費の決まり)。

(c) ユーザー決定
31. 大型建設事業は資産として残し、建てた日の損益・週間ランキングの利益には数えない(分類 `landmark`、`infra`。`buildMul` と追い風の 0.7 は掛けない)。
32. 寄付で減った純資産は週間ランキングで戻す(`shiftBase`)。決算では利益から引き、上限は利益の1割。
33. AI 会社は新しい会社への追い風を受ける。AI 会社には目標と称号を出さない。
34. 目標の報酬は自動で現金に入れ、週間ランキングの利益に数えない(決定済み)。

### K アプリの外回り(取り込み済みの設計)

(a) この約束に合わせる
1. `server/index.ts` の順番は 5.3(A1 → B1 → K-1)。設計書の「A1 のあと」はそのまま正しい。
2. 列 `INSTALL_GUIDE_SEEN` は schema.ts に手順を足す形で、番号は取り込む直前に付け直す(7章)。

(b) レビューの指摘
- 直っていない指摘はない(#389 の追加コミットで反映済み)。

(c) ユーザー決定
- 関わる決定はない。直しの PR は、上の2つが設計書と食い違っていれば出す(食い違いがなければ出さない)。

### M 配信の負荷(PR #391)

(a) この約束に合わせる
1. 観戦ページは `map.structures` と `map.structureVer` を受け取る(4.1)。束 C の描画の変更(チャンクの層、`chunkRenderer.ts` の引数)のあとに測り直す。

(b) レビューの指摘
2. 3節の「CPU 81%(1回)」は消すか「参考」にし、今の値は M-1 で企画書と同じ測り方(10分ずつ3回)で取り直す。
3. メモリの見張りの値は `memory.current` ではなく、`memory.stat` の anon+shmem か、`memory.current` から `inactive_file` を引いた値。ST の「700MiB 以下」も、どの値で測るかを書く。
4. 上限で落ちるとき、docker は `memory.oom.group` を立てていないので、落ちるのはいちばん大きい子のプロセスの見込み。どのプロセスが終わるかと、終わったあとの画面を M-3 の試験で記録する。どのプロセスにも割り当てられていない共有メモリは戻らないので、OOM がくり返すおそれも書く。
5. 企画書31の3「配信では使わない画面の部品と描画の処理を読み込まない」を 4.2 に入れる。`page-fix/`・`extras.ts`・`telop.ts` を6節の表に足す。`#lcd { opacity: 0.999 }` を残すか見直すかを書く。
6. 禁止するものに `/proc/<pid>/environ`、`docker inspect`、`docker exec … env`、`docker compose config`、`top` の引数表示を足す。PT は、これらと cmdline・`ps` の args・`aux` を grep で見つける試験にする。
7. 試験用のコンテナの立て方を決める(`container_name` が固定のため、配信を止めるのか、別の名前と `TEST_FILE` で短時間だけ動かすのか)。
8. 解像度を変えるなら `chunkRenderer.ts` の引数で解像度も渡すと書く(束 C と相談)。
9. CPU の目標への見込みを、どの案で何ポイント減らすかで書く。ソフトで描く道の指定(`--use-angle=swiftshader` など)を本命に移すか、Chromium の合成が60コマで回っていないかを測る、地図の絵の描き方と渡す量を減らす、を足す。描画の解像度を下げるのは画質に関わるので相談の項目にする。
10. VAAPI: 色味の比較(CPU と GPU の変換の違い)を 5.2 に足す。`VAAPI_SCALE=1` で失敗したとき、自動で今のフィルターに戻す。
11. ブラウザを終わらせるときは `$!` の PID を使い(`pkill -f`・`pgrep -f` は引数を読むので禁止)、子のプロセスが全部終わるまで待ち、毎回 `/tmp/profile` を消す。見張りは別のサブシェルなので、ファイルなどで知らせる。
12. 用語をそろえる(「サーバーに接続中…」と「準備中」)。

(c) ユーザー決定
13. 配信に黒い画面を出さない: 3時間ごとの読み込み直しと、メモリの量を見てブラウザを起動し直す処理はやめる。上限で落ちたときの立ち直り(コンテナごと起動し直す)だけ残す。
14. 受け入れは2段階: M-1〜M-3 を自宅に出した時点と、v3 の公開後(観戦ページの変更が効いてから)。
15. 1時間ごとの cron の追加と、試験で配信を止める時間は、そのときにユーザーの許可を取る。

## 11. ユーザーの決定(2027-01-01)

この文書で使ったユーザーの決定。

- 本社: 損益・決算・週間の費用に数えない。払った額をそのまま資産に数え(値下がりなし)、建てても純資産は変わらない。建て替え・移転では古い分を資産から外す。
- 大型建設事業: 資産として残し、建てた日の損益・週間ランキングの利益には数えない。
- 再開発・産業への出資: 純資産は減る。損益・決算・週間の利益には数えない。
- 寄付: 週間ランキングで戻す。決算では利益から引き、上限は利益の1割。
- 街の道路は会社の線路を横切ってよい。
- 大規模修繕で毎日の修繕費は新品の額に戻す。古いセーブの建てた日は散らす。
- 自動の採用は切り替えで残す(採用予算が0円でない会社は「入」で始める)。研修の段階は受け継がない(お知らせで伝える)。
- 夜の色付けは束 C の最初に前倒し。バス停の屋根は会社の色。
- 配信に黒い画面を出さない(定期やメモリ超過でのブラウザの起動し直しはしない。上限で落ちたときの立ち直りだけ残す)。
- AI 会社: 本社は事務所だけ建てる(建て替えなし)。貨物の路線を走らせる。新しい会社への追い風を受ける。目標と称号は出さない。
- 事故の停止はゲームの2時間(1,500 tick、今の速さで現実の約5分)。
- 利用規約の競売は直す。競売・買収に触れた過去のニュースとリリースノートは消す。
- 車両基地・車両センター・施設の建設費が純資産に二重に入る v2 からの不具合(建てたときの `spend('build')` で `infra` に入り、`assetValue` も車両基地・車両センターを建設費の0.5倍、施設を `facilityValue` の0.7倍で足す)は、v3 で束 E が直す。数えるのは `assetValue` の評価額の側だけにし、この4つの払い(車両基地、車両センター、番線の追加、施設の建設)は `infra` に入れない。更新のときに差分を1度だけ `infra` から引き(済んだ印 `v3Assets`)、週間ランキングの伸びからは `shiftBase` で消し、純資産が下がる会社には束 B の更新のお知らせ(`CompanyNotice` の `kind: 'v3-upgrade'`)で伝える。融資の上限・信用・株価・純資産の順位・政府の区分けは、下がった純資産で動く(返済は求めない)。2.1 の「v2 と v3 で同じ値」の PT は、この `infra` だけ例外。詳しくは E-staff-money.md の2章。
- 地図の表示の切り替え(束 I の遅延の表示、束 J の過疎地の印)は、パソコン・スマホとも「その他」の中に置く。決まったボタン配置は変えない(D-ui-shell.md 4.3)。
- 車両センターで壊した建物の人口分(束 H の `razed`)は、街が建物を建てて人口が戻った分だけ減らす。寂れの下限は元に戻る(H-towns.md 6節)。
- 束 G の4点を確定: 鉄道専門の AI 会社は貨物列車を走らせない。地下鉄の駅では貨物を扱わない。AI 会社は産業に出資しない。INDUSTRY.md の残りの3つ(国策との連動、産業のまわりの人口の伸び、貨物の便の優先度)は v3 では入れない(G-cargo-industry.md 15章)。

## 12. 解釈して決めたこと(PM の確認用)

- 本社の建て替え・移転で古い分を資産から外して純資産が減る分も、週間ランキングの伸びからは `shiftBase` で消した(企画書23「有利・不利はない」に合わせた)。
- 大型建設事業の値段に、国策の倍率と新しい会社への追い風を掛けないことにした(企画書24の決まった額のため)。
- `CHANGELOG.md` は開発の記録として残し、プレイヤーが読むリリースノート(`releaseNews.ts`)とニュースからだけ消すことにした。
- 本社の値段には、国策の倍率(`buildMul`)と開業支援(新しい会社への追い風)の割引を掛けない。値段は見た目の段階ごとの決まった額なので、大型建設事業と同じく `payExact` で払う(D-ui-shell.md 10.2)。
- 束 D の D2 と D3 は1つの PR にする(帯と小窓だけを先に出すと、D4 までのあいだ開けない画面が出るため)。
- `tools.overlay`(建てるときの予定地の表示)は、夜の色付けで暗くしない(予定地は夜でも見やすいほうがよいため。C-sprites.md の夜の色付け)。
- 本社と大型建設事業の版の名前: 地図の側は `map.structureVer`、`replicate.ts` の `Client` の送った版だけ `structuresVer`(4.1)。
- `crossingAdded` は `GameMap.onCrossing` のフックで1か所から出す(5.1)。
- `sim.companyEvents` と振り分けの処理は束 I の PR 3 で作る(1.5)。
- 地図の表示の切り替えの入・切は端末に覚え、遅延の表示はその接続にだけ送る(10章 I の3b)。
- 束 A の A0(土台の骨組み)を新しく作り、前提なしで最初に出す。A4 は DB への書き込み・起動の順番の中身・起動したときの全アカウント分の `setLastLogin`・グラフの期間で、H3 と A2 のあと。起動の順番の形は B1 が A0 のあとに作る(A0・A4・B1・H3 の順番の循環をなくすため)。
- `CompanyNotice` は `'v3-upgrade' | 'event'` の合併型(3章)。
- `townFirstService` は `everServed` が false から true に変わったときだけ出す(5.1)。
- 遅れの理由の型は `DelayReason`、渋滞は `'jam'`(5.2)。
- E1 で 2.1・2.2 の全部の分類を `CAT_CLASS` に入れ、ほかの束は表を触らない。E1 のあとの `economy.ts` は関数を足すだけで並行できる(5.3)。
- 寄付の決算での差し引きは、束 J が自分の番で economy.ts に入れる(2.2)。
- 食品の効果の式は束 H が決める(束 G は `townSupply` を用意するだけ)。
- 大規模修繕の時期の出来事は `majorRepairDue`(束 E が決め、束 I の合併型に足す)。
- `chunkRenderer.ts` の引数 `maxCacheMB`・`resolution` は束 C の PR 2 で足す(束 M は観戦ページから渡すだけ)。
- 束 J の J7 は仮の絵で先に出し、束 C の PR 6 で絵を差し替える。
