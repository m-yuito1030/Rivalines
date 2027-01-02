# 束 G 貨物と産業の設計(v3)

対象の要件: R-04(食品の流れ)、R-05(木材の流れ)、R-06(貨物列車)、R-67(INDUSTRY.md の書き直し)、R-49(産業への出資)。2027-01-01 の PM 決定で、AI 会社の貨物の路線(ユーザー決定)も束 G が受け持つ(8)。
正本は [V3_PLAN.md](../../V3_PLAN.md) の4と24、[V3_REQUIREMENTS.md](../../V3_REQUIREMENTS.md)、束をまたぐ約束 [00-interfaces.md](00-interfaces.md)(食い違ったときはこちらが正本)。今の実装は [INDUSTRY.md](../../INDUSTRY.md) の「フェーズ1 の実装」。
数字に「仮」とあるものは、早送りの試験で決めてこの文書に書き戻す。画面の言葉は仮で、実装のときに [JAPANESE_RULES.md](../../JAPANESE_RULES.md) の手順で決める(試作の文を正本にしない。00-interfaces の7)。

セーブの呼び方: この文書で「公開中のセーブ」は、公開中の v2.x の版のセーブを指す。その中の産業の形は `IndustrySave` v1 で、公開サーバーのセーブには `industry` そのものがない(2・7)。

## 1. 今のコード(2027-01-01 の develop-v3 で確かめたこと)
- 産業は `src/shared/sim/industry/`。種類は `IndustryKind = 'mine' | 'mill' | 'factory'`、貨物は `CargoKey = 'ore' | 'steel' | 'goods'`。数字は `config.ts`、運賃は `network/fares.ts` の `CARGO_FARE`。
- 加工場の入力は1種類だけ(`IndustrySpec.input`)。街が受けとるのは `goods` だけで、`TownDemand` は在庫を1つだけ持つ。
- 置き場所は区画(1024×1024)ごとに1回(`Industries.regions`)。番号は `区画の番号 × 16 + 何番目か`(`ID_SLOTS = 16`)で、鉄の流れは1〜4番を使う。
- 生産は 600 tick ごと(`Industries.step`)、月の初めに稼働率と価格(`monthly`)。1日の締めの処理はない。
- 貨物の路線はバス停だけ。断っているのは3か所: サーバーの命令 `server/commands/route.ts:35`(文は「貨物の路線は、いまはバス停だけで作れます」)、`transit.ts` の `addRoute`(`freight && first.kind !== 'road'`)、画面の `routePanel.ts:189`(「＋貨物」が `data-kind="road"` の決め打ち)。`transit.ts:501` の既定の車種は `FREIGHT_MODELS[0]`(貨物バス)。
- 貨物の車両は `data/models.ts` の `FREIGHT_MODELS`(貨物バス3車種)。車両の積み荷は `Vehicle.freight: ['ore' | 'steel' | 'goods', 数, 積んだ停留所][]`(`network/types.ts:170`)。積むのは `passengerFlow.ts:181` から `cargoLoad`、降ろすのは `motion.ts:145` から `cargoUnload` で、どちらも車両の種類を見ていない。
- 運賃の知らせ `onFare(mode, amount, routeId, vehicleId)` は4つの引数。呼ぶのは `industries.ts:213`(貨物)、`motion.ts:153`・`passengerFlow.ts:196`(乗客)、受けるのは `simulation.ts:214`。
- 電車の分割(`trainOps.ts:44-80`)は、乗客の `cargo` を両数の割合で分けて `loadB` を数えるが、`freight` の積み荷は分けず、`{ ...v }` で新しい編成に同じ配列を共有してしまう。
- 届いた商品は `town.pax += 数 × GOODS_GROWTH` で、乗客と同じように街の成長を速める。
- 地形: 川は、海より高い土地を `SEA_LEVEL` まで彫って作る(`bigTerrain.ts:128`)。`heightAt <= SEA_LEVEL` だけでは海と川・湖を分けられない。
- AI 会社は `server/ai.ts` の `AiPlanner`。専門(バス・鉄道・不動産・総合)と性格(攻め・慎重)で、プレイヤーと同じ命令(`execute`)を使う。今は貨物を運ばない。

## 2. 貨物と産業の種類を一般化する(G-1)
鉄の流れの動きは変えずに、種類を増やせる形にする。

- `CargoKey` に `crop`(農産物)、`fish`(水産物)、`food`(食品)、`log`(原木)、`lumber`(木材)を足す。型の名前は `CargoKey` に統一する(00-interfaces の5.2)。`Vehicle.freight` の型も `CargoKey` を使う(`types.ts:170` の決め打ちの3種をやめる)。
- 流れの表 `CHAINS` を新しいファイル `industry/chains.ts` に作る(00-interfaces の5.2)。
  ```ts
  export const CHAINS: { id: 'iron' | 'food' | 'wood'; steps: CargoKey[][] }[] = [
    { id: 'iron', steps: [['ore'], ['steel'], ['goods']] },
    { id: 'food', steps: [['crop', 'fish'], ['food']] },
    { id: 'wood', steps: [['log'], ['lumber']] },
  ];
  ```
  1つの段に複数の原料を持てる(食品工場は農産物か水産物)。束 J の目標7・10(1つの流れ・3つの流れ)はこの表で判定する。
- `IndustrySpec.input?: CargoKey` を `inputs?: CargoKey[]` にする。食品工場は農産物と水産物のどちらでも動く。在庫は入力の合計で持ち、どちらが来ても同じ量の食品を作る(仮)。
- 街が受けとる貨物を `TOWN_CARGO = ['goods', 'food', 'lumber']` にする。`stopAccepts` は、人口 `GOODS_MIN_POP`(300・仮)以上の街の停留所で3つとも受けとる。今の `stop.pop > 0`(停留所のまわりに住む人がいる)の条件は残す(街の外れの停留所で受けとらないため)。
- `TownDemand` は貨物ごとの在庫と価格を持つ形にする: `{ id, by: Partial<Record<TownCargo, { stock, price, mGot, lastGot }>>, got30: Record<TownCargo, number[]> }`。`got30` は直近30日の1日ごとの届いた量(4の `townSupply` に使う)。
- `CARGO_FARE` に5種を足す(仮: 農産物・水産物・原木は鉄鉱石と同じ、食品・木材は鋼材と同じ)。
- セーブは `IndustrySave.v: 2`。v1 を読むときは、`towns[].stock/price/mGot/lastGot` を `by.goods` に移し、`got30` は空で始める。鉄の流れの状態は1つも変えない。

## 3. 食品と木材の流れ(G-2)
| 種類 | 名前(仮) | 大きさ | 入力 | 出力 | 1区画の数(仮) | 置き場所(仮) |
|---|---|---|---|---|---|---|
| `farm` | 農場 | 3×3 | なし | 農産物 | 2 | 平らな低い土地、街の中心から28マス以上 |
| `port` | 漁港 | 2×2 | なし | 水産物 | 1(海岸がある区画だけ) | 海から3マス以内の陸(下の「漁港」) |
| `foodplant` | 食品工場 | 3×3 | 農産物・水産物 | 食品 | 1 | 最初の農場から70マスほど |
| `forest` | 森林 | 3×3 | なし | 原木 | 2 | 高めの土地(鉄鉱山より低い所を好む) |
| `sawmill` | 製材所 | 3×3 | 原木 | 木材 | 1 | 最初の森林から70マスほど |

- 生産量と加工の上限は鉄の流れと同じ(一次は 20、加工は 24・仮)。稼働率と価格の決まりも同じ関数(`economy.ts`)を使う。
- 番号: 鉄の流れは今のまま1〜4番。新しい種類は、置けたかどうかに関わらず決まった番号を使う(農場5・6、漁港7、食品工場8、森林9・10、製材所11)。16番までに収まる。
- 乱数: 新しい種類は、鉄の流れとは別の種(`seed ^ 区画 ^ 別の定数`)で置く。新しい世界では、鉄の流れの置き場所は v3 の前と同じになる。
- 置き場所の判定: 新しい種類は、`industrySiteFree` が通る空き地で、すでにある産業(鉄の流れを含む)の実際の位置から `IND_SPACING` 以上離れた所に置く。鉄の流れの置き方をもう一度計算して比べることはしない(古いセーブでは、鉄の流れの産業が移し替えで最初の場所から動いていることがあるため)。
- 今のワールドへの置き方: セーブに `regions3: number[]`(v3 の種類を置いた区画)を足す。`ensureRegion` は、鉄の流れを `regions`、v3 の種類を `regions3` で別に確かめる。置くのは空き地だけなので、道路・線路・建物・プレイヤーの施設は動かさない。置けなかった産業は作らない。
- 少しずつ置く(サーバーの1回の処理を止めないため): 区画の産業は、街に続けて `discoverStep` の持ち時間の中で少しずつ置く(`ensureRegionSteps`。場所を1つ試すごとに区切る)。区画の印(`regions`・`regions3`)はすぐ付けるので、保存(`state`)と `discoverNear` の前には `finishRegion` で最後まで置く。探している間にプレイヤーなどが使った場所の産業は置かない。
- 古いセーブの2つの場合:
  - `industry` があるセーブ(自宅の v2 など): 鉄の流れは `restore` で読み、そのあと見つかっている区画すべてに v3 の種類を置く。
  - `industry` がないセーブ(公開サーバー): `ensureAll` で、鉄の流れと v3 の種類を区画ごとに一度に置く。区画の中では鉄の流れを先に置く。
  - どちらも、一度読んでセーブし直したあとにもう一度読んでも、v3 の産業は移らない(`regions3` と保存した位置をそのまま使う)。
- 古いセーブで鉄の流れの産業を移すとき(`industries.ts:284` 付近の `restore`)、元の位置を使っていた停留所として、バス停だけでなく貨物列車の駅も見る(G-4 のあとは駅も貨物を扱うため)。
- 漁港: 敷地はすべて `SEA_LEVEL + 2` 以上の陸で、敷地のまわり3マス以内に海のマスがあること。海のマスは、次の両方を満たすもの。
  - 川を彫る前の高さが `SEA_LEVEL` 以下。大きい地図は、`world/bigTerrain.ts` の `bigHeight(x, y, seed, octaves)` に「川を入れない」引数(`noRiver?: boolean`)を足して見る(今の `octaves` を減らす呼び方は地形の細かさも変わるので使わない)。小さい地図も `carveRivers`(`world/terrain.ts`)で幅1の川を彫るが、川を入れない高さは残していないので `heightAt` で見る。幅1の川は半径8マスに海の高さのマスが17ほどしかなく、下の40マスの閾値でほぼ外れる。
  - そのマスのまわり半径8マスの中に、海の高さのマスが40マス(仮)以上ある(湖と、川の広い所を除くため)。
  - 海岸のない区画には置かない。その区画の食品工場は農場だけで動く。
- `MAX_IND_SIZE` は 4 のまま(新しい種類は 3 以下)。

## 4. 街への効果の口(G-3)
企画書4の「食品: 成長が速くなり、寂れにくくなる」「木材: 住宅が増えやすくなる」。街の成長と衰退は束 H の持ち物で、`towns.ts` は H だけが触る(00-interfaces の5.3)。G は値を渡す口だけを作り、H が `towns.ts` の行を足す。

- 届いた知らせ: 荷を下ろしたら `sim.bus` に `cargoDelivered` を出す(00-interfaces の5.1)。形は `{ companyId, cargo: CargoKey, units, to: { kind: 'industry' | 'town', id }, tick }`。出すのは `Industries.unload`(`cargoUnload`)の中で、街にも加工場にも出す。H は `to.kind === 'town'` の分を街の記録に、J は目標6・7・10に使う。`onTownCargo` のような別のコールバックは作らない。
- `Industries` は `bus` をコンストラクタの引数(または `attachBus(bus)`)で受け取る。渡さないとき(単体テスト)は `NULL_BUS`。
- `townSupply(townId, cargo): number`(0〜1): 直近30日に街に届いた量(`got30` の合計)を、街の30日分の需要(人口 × `GOODS_PER_POP_MONTH`・仮)で割った値。月初めの在庫の減り方で揺れないよう、在庫ではなく届いた量で数える。`got30` は1日の締め(6番)で1日ずらす。
- `consumeWood(town): boolean`: 街の木材の在庫が5(仮)以上なら5を使って true を返す。H の `growTown` が、住宅を1軒建てたあとに呼び、true ならもう1回 `tryPlaceHouse` を試す。
- 食品の効果の式(成長の速さと寂れにくさ)は H に任せる(PM 決定。H-towns.md 12節)。G は `townSupply` を用意するだけ。
- 乱数(H に渡すこと): 木材でもう1回 `tryPlaceHouse` を試すと、ゲーム全体の乱数を余分に使い、そのあとの成長の流れが変わる。H の PR で入れるときは、木材の分の乱数を街ごとの別の流れにする。
- 商品・食品・木材とも、届いた量の `GOODS_GROWTH`(0.5・仮)倍を `town.pax` に足すのは今の商品と同じ。
- 確かめ方(R-04・R-05 の受け入れ条件): 早送りのテストで、同じ段階・同じ人口の街を2つ作り、片方にだけ毎日食品(または木材)を届ける。30日後の人口の伸び、建った住宅の数、寂れ始めるまでの日数を比べる。H の行が入ったあとの IT で行い、差の基準は試験で決めて企画書4に書く。

## 5. 貨物列車(G-4)
- 車種: `FREIGHT_MODELS` に、鉄道の貨物列車を2車種足す(仮: 1両30トン・2〜12両、1両40トン・4〜20両)。名前と色は架空のもの。絵は束 C の R-08 と一緒に頼む。できるまで、今の電車の絵の番号を仮に使う。
- 路線を作れる停留所: バス停だけか、地上の駅だけ(地下鉄の駅は除く。確定(ユーザー決定 2027-01-01))の貨物の路線を許す。バス停と駅を混ぜた貨物の路線は今までどおり作れない。直す所は次の4つ。
  - `server/commands/route.ts:35` の、バス停だけを許す判定(170行の文は「貨物の車両」に合わせる)。
  - `transit.ts` の `addRoute` の判定と、`transit.ts:501` の既定の車種(鉄道の貨物の路線では、最初の貨物列車)。
  - `routePanel.ts:189` の「＋貨物」の `data-kind="road"` の決め打ち。バス用と鉄道用の2つを出すか、押したあとで選ぶ(画面は束 D の新しい路線の画面に合わせる)。
- 混載しない: 乗客の路線に貨物列車、貨物の路線に乗客の電車は買えない。今の `model.freight` と `route.freight` の比べ方(`transit.ts` 719・878 行、`serviceOps.ts:278`、`route.ts:170`)が、そのまま鉄道にも効く。断るときの文は「貨物バス」から「貨物の車両」にする。
- 積み降ろし: `cargoLoad`・`cargoUnload` は車両の種類を見ていないので、そのまま動く。駅の集客圏は `CATCH.rail`(6マス)で、産業の拾い方(`refreshIndustryCatchment`)も同じ。
- 分割(`trainOps.ts:44-80`): 積み荷の各ロットを両数の割合で分け(端数は前の編成)、後ろの編成には新しい配列を作る(`{ ...v }` で前の編成と配列を共有しない)。`loadB` は、乗客の分に積み荷の分を足して計算し直す。
- 併結: 同じ「貨物の種類と積んだ停留所」のロットをまとめる。貨物の列車と乗客の電車は併結できない(`coupleOrder` で断る)。
- 車両センター・信号・踏切: 乗客の電車と同じに扱う。
- 運賃の売上: G-4 は `onFare` に5番目の引数 `freight?: boolean` を足し、呼び出し元と受け手の型を合わせるだけにする(00-interfaces の5.2)。`industries.ts:213` だけが `true` を渡し、`motion.ts:153`・`passengerFlow.ts:196` は渡さない(`false` と同じ)。受け手の `simulation.ts:214` は引数を受け取るだけで、売上の分類は今のまま(`fare-road` など)にする。テストの `industry.test.ts:186・295` の受け手も型を合わせる。受け手で分類を `freight-road`・`freight-rail`(00-interfaces の2.2)に分けるのは、束 E の E4(R-07)が行う(G-4 の前提に E1 の `CAT_CLASS` がないため。00-interfaces の10章 E-4)。
- 触るファイル: `data/models.ts`、`network/transit.ts`・`trainOps.ts`・`serviceOps.ts`・`fleet.ts`(車種の一覧と台数)・`routing.ts`(駅だけの貨物の路線の経路)、`server/commands/route.ts`、路線の画面。

ファイルの順番(00-interfaces の5.3): `trainOps.ts` は束 G だけが触る(束 I は `transit.ts` の包みと `releaseAll` で `resync` を呼び、`trainOps.ts` は触らない)。束 E の E5 は G-4 のあとに触る。`transit.ts`・`motion.ts` は束 I の PR 2・3 も触るので、G-4 は束 I の PR 3 のあとに載せる(`motion.ts` は PR 2 のあと)。`passengerFlow.ts` は束 I の PR 4 のあと。`fleet.ts` は G-4 が先、束 E の R-35 があと。`transit.ts` の `onFare` は G-4 が引数を足してから束 E の E4。どの PR にも「`trainOps.ts`(または `fleet.ts`・`onFare`)を触る」と書く。

## 6. 産業への出資(G-5、R-49)
企画書24。プレイヤーは産業を建てず、今ある産業にお金を出して大きくする。

- 段階: `Industry.tier?: 0 | 1 | 2 | 3`(ないときは0)。段階ごとに生産量(一次)と加工の上限(加工)が1.5倍(仮)。
- 金額(仮): 大きさで決める。小(2×2)は2億・4億・6億円、中(3×3)は5億・10億・15億円、大(4×4)は10億・20億・30億円。企画書の「小の1段目が2億円、大の3段目が30億円」に合う。
- お金の扱い(ユーザー決定。00-interfaces の2.2・11): 分類は `invest`。純資産は減るが、損益・決算・週間ランキングの利益には数えない(`day`・`fiscal`・`asset` の印はどれも付けず、`shiftBase` もしない)。明細は `invest_industry`(1件ずつ、2.3)。払い方は束 E の `CAT_CLASS` の上で `pay('invest', 金額)` を使い、`Company.detail('invest_industry', 金額, { note: 産業の名前と段階 })` を書く。`economy.ts` は E1 のあとで、関数を足すだけにする(D6・H7・J とは並行でき、あとから出す側が載せ直す。00-interfaces の5.3)。
- 工事: 工事中の印は `Industry.build?: { owner, done: 完成する日 }`(00-interfaces の4.2)。工事はゲームの30日(仮)で、つないでいなくても進む(払い済みのため。00-interfaces の8)。工事中はその産業にもう出資できない。取り消しはできず、払ったお金は返さない。
- 完成: 段階を1つ上げ、`funders[段階 - 1] = 会社`、`sim.bus` に `investStage`(`{ industryId, companyId, stage, maxStage: 3, day }`)を出す。束 J の目標14はこの知らせで判定する。`Industry.funders`・`tier` はそのまま持つ。
- 読むだけの関数: `Industries.industryFunders(industryId): number[]`。`funders` の会社を重ねずに(同じ会社が2つの段階に出資しても1つで)返す。0(持ち主なし)は含めない。束 J が、読み込んだときの目標14の判定と、出資した会社の一覧の表示に使う。
- 会社が消えたとき(`removePlayer`): その会社を `funders` から外して 0(持ち主なし)にし、`prio` と工事中の `build` の持ち主もその会社なら外す(工事は続け、完成しても先に積める期間は付けない)。段階は下げない。
- 先に積める: 完成した日から30日(仮)、`Industry.prio = { owner, until: 日 }`。そのあいだ、増えた分(生産量のうち `1 − 1/1.5^tier` の分)は、出資した会社の貨物の路線が停まる停留所だけに分ける。残りは今の `distribute` でほかの会社と同じ条件で分ける。出資した会社の路線が停まっていなければ、増えた分もふつうに分ける。
- 運ばれないとき: `Industry.idleDays`(運び出しが0の日が続いた数)を1日の締めで数える。30日(仮)続いたら、生産の倍率を段階0に戻す。1日でも運ばれたら0に戻し、倍率も戻る。段階そのものは下げない。
- つないでいない会社の守り(00-interfaces の8): 出資した会社(`funders` のどれか)が `sim.isProtected(id, day)` で守られている日は、`idleDays` を数えない(増やさないが、0にも戻さない)。出資した会社が休んでいるせいで産業が止まらないようにするため。
- 1日の締め: `Industries.daily(day)` を足す。中身は、`got30` を1日ずらす、`idleDays` を進める、工事の完成と `investStage`、先に積める期間の終わり。00-interfaces の6の6番(産業の日の処理)に入れ、`simulation.ts` には呼び出しを1行足す。数は産業の数だけで、毎 tick の処理は増やさない。
- 操作: サーバーの命令 `industryInvest { id }` を `server/commands/` に足す。確かめること: 会社の現金、段階が3未満、工事中でない、ログイン中。型は `src/shared/protocol/industry.ts` に書き、`protocol.ts` には束 G の区切りの中に1行だけ足す(00-interfaces の7)。
- 画面: 産業の窓に段階、工事の残り日数、先に積める会社と期限、止まっている理由(「30日運ばれていない」)を出す。`IndustryView` に `tier`・`buildLeft`・`prio`・`starved` を足す。段階ごとの設備の絵は束 C の R-08 ができてから付ける。それまでは仕組みと画面の文字だけで先に進める。描くのはチャンクで、段階が変わったときに `markDirty` する(00-interfaces の4.3)。

## 7. 保存・通信
- セーブ: `IndustrySave` を v2 にする(2・3・6の足した項目)。公開中のセーブ(v1、または `industry` なし)は読める。v2 を v2.x の版のサーバーで読むことは考えない(戻すときはセーブの控えを使う。企画書12)。
- 通信: `IndustryView.kind` の種類が増え、6の項目が足される。`init` の `industry: true` は変えない。停留所の貨物の待ち(`cargo`)は種類が増えるだけ。PR に「通信を変えた」と書く。

## 8. AI 会社の貨物の路線(G-6、PM 決定)
ユーザー決定(00-interfaces の11)で、AI 会社も貨物の路線を走らせる。判断は今の AI と同じく、決まったルールで、命令はプレイヤーと同じもの(`execute`)を使う。

- 運ぶ候補の問い合わせ(G が用意、読むだけ): `freightLegs(origin: { x, y }, maxDist): FreightLeg[]` を `industry/chains.ts` に置く。
  - 形: `{ from: 産業の番号, cargo: CargoKey, to: { kind: 'industry' | 'town', id }, dist, score }`。
  - 中身: `origin` から `maxDist` の中の、生産している産業(一次と、在庫のある加工場)ごとに、その貨物を受けとるいちばん近い相手(加工場か、人口 300 以上の街)を1つ選ぶ。
  - `score` は `先月の生産量 × 運賃(dist) ÷ dist`(仮)。すでにどこかの会社の貨物の路線が停まっている産業は、`score` を半分にする(仮。取り合いを減らす)。
- 誰が運ぶか: 専門がバスと総合の会社が、貨物バスで運ぶ。総合の会社は、今の「バス・不動産・鉄道・不動産」の順に「貨物」を足す。鉄道の専門の会社は、v3 では貨物列車を走らせない(確定(ユーザー決定 2027-01-01)。線路の探し方が貨物の産業の場所に合わないため)。
- 進め方: 新しい `FreightProject`(`type: 'freight'`)を作る。中身は `BusProject` と同じ段階(道路の計画 → 道路 → 停留所 → 車庫 → 路線 → 車両)で、端を街(`Town`)ではなく `FreightLeg` の産業と行き先にする。道路・停留所・車庫・車両の処理は `BusProject` と共用し、街を前提にしている所(`giveUp`・`finish`)だけ分ける。
  - 停留所(産業の側): 産業の敷地から4マス(`CATCH.road`)以内のマスだけで探し、道路に面したマスに置く。置ける所がなければ、その計画をあきらめる。
  - 停留所(行き先が街のとき): 街の中で、停留所のまわりに住む人がいる(置いたときの `stop.pop > 0`)マスを選ぶ。2の `stopAccepts` が `stop.pop > 0` を条件にしているため。行き先が加工場のときは、産業の側と同じ探し方。
  - 路線は `routeCreate { stops, freight: true }` で作り、車両は貨物バスを買う。
- 失敗の記録: `giveUp` は今 `pairKey(p.a, p.b)` で街の組を `failed` に入れる。貨物の計画は、別の集合 `failedFreight` に「産業の番号と行き先」(`${from}>${to.kind}${to.id}`)のキーで入れ、`freightLegs` の候補から外す。
- 終わったとき: `finish` は今 `s.connected` に街を足して `s.routes++` する。貨物の計画では `connected` に足さず、`AiState` に足す `freightRoutes` を1つ増やす。乗客の路線の数 `routes` とは別に数える。
- 上限(仮): `STYLES` に `maxFreight` を足す(攻め2本、慎重1本)。
- 選ぶ順番(`act`): 計画がないときは、今の `maxRoutes` を見る前に、貨物を選ぶかを決める。
  - 総合の会社: 今の順番に「貨物」を足し、「バス・不動産・貨物・鉄道・不動産」の順に回す。貨物の番で `freightRoutes >= maxFreight` か候補がないときは、不動産に回す(今の、作れないときの扱いと同じ)。
  - バス専門の会社: 乗客の路線が `maxRoutes` に届いたあと、または乗客の路線を2本作るごとに1回、貨物を選ぶ(仮)。`freightRoutes >= maxFreight` なら選ばない。
  - 不動産・鉄道の専門の会社: 貨物を選ばない。
- 起動し直したあと: AI は何も保存しないので、最初の行動の前に、その会社の路線のうち `route.freight` のものを数えて `freightRoutes` に入れる。そうでないものは今のまま `routes` に数える(今、起動し直したあとに `routes` をどう数えているかに合わせて、同じ場所で数える)。`failedFreight` は空から始める。
- お金: 今の `canSpend` と同じく、手元に残す額を守る。出資(6)は AI はしない(確定(ユーザー決定 2027-01-01)。企画書24のお金持ち向けの使い道で、AI の目標と称号は出さないため)。
- 保存: 今の AI と同じく何も保存しない。起動し直したあとは、今ある貨物の路線を数えて続ける。
- 触るファイル: `server/ai.ts`(と `ai.test.ts`)。`industry/chains.ts` の `freightLegs` は G-2 のあとに足す。
- テスト: 早送りで、総合とバスの AI 会社が、上限の本数まで貨物の路線を作って貨物を運ぶ。手元の額を下回らない。出資はしない。

## 9. 負荷(企画書10)
- 1区画の産業が4から最大11に増える。`step()` は産業と停留所の数に比例するので、600 tick に1回の処理が最大で約2.75倍になる。
- `server/loadtest.ts` に、貨物の路線(貨物バスと貨物列車)を作る場面を足す。変える前と後の `step()` の時間と、長いコマの数を測って PR に書く。
- 毎 tick の処理は増やさない。出資と `got30` は1日の締め、木材は街の成長の予定のときだけ、AI は今の行動の間隔のまま。
- 画面に送る産業は、今までどおり見えている所のまわりだけ。

## 10. 9言語と文言
- 新しい文: 産業5種・貨物5種の名前、出資の画面、貨物列車の車種名、断るときの文。`tr()` を通し、9言語の訳を足す。v3 の新しいキーは、D1 で作る束 G の見出しの下に足す(00-interfaces の7)。
- 名前(農場・漁港・食品工場・森林・製材所、農産物・水産物・食品・原木・木材)は仮。PG で JAPANESE_RULES の手順で検索して決め、記録する。

## 11. R-67(INDUSTRY.md の書き直し)
G-1 の PR で、INDUSTRY.md の「範囲」のフェーズ2・3を企画書4の内容に書き直す。
- フェーズ2 は「v3 で入れるもの」とし、この文書の2〜6と8を指す。
- フェーズ3 の項目は、次のとおり分ける。
  - 石油・航空の貨物・船の貨物は、企画書1で v3 では作らないと決めたので「作らない」に移す。
  - AI 会社の貨物は、v3 で入れる(8)。企画書1の「作らないもの」には入っていない。
  - 政府の国策との連動(環境規制のときの重工業の運行費)は、v3 では入れない(確定(ユーザー決定 2027-01-01))。企画書26の均衡の仕組みは政府の公募と補助で、国策の種類は増やさないため。「v3 では作らない」と書く。
- フェーズ1 の未実装の3つは、次のとおり書く。
  - 「経営の画面で貨物の運賃を分ける」は、束 E の R-07 を指す(5の `onFare` の印で分ける)。
  - 「製鋼所・工場のまわりで人口の伸びを下げる」は、v3 では入れない(確定(ユーザー決定 2027-01-01))。企画書5の街の成長と衰退は運んだ量で決め、場所の影響は足さないため。
  - 「停留所・道路の混雑で貨物の便の優先度を下げる」は、v3 では入れない(確定(ユーザー決定 2027-01-01))。毎 tick の処理が増えるため(企画書10)。
- 「乗客だけの世界(INDUSTRY=0)」の受け入れ条件は、環境変数がなくなったので消す。

## 12. PR の分け方
| PR | 中身 | 主に触るファイル | 前提 |
|---|---|---|---|
| G-1 | 2(種類の一般化、`CHAINS`、セーブ v2)と R-67。鉄の流れの動きは変えない | `industry/*.ts`(`chains.ts` は新規)、`network/types.ts`、`network/fares.ts`、`docs/INDUSTRY.md` | なし |
| G-2 | 3(食品・木材の産業の置き場所と生産、今のワールドへの置き方) | `industry/placement.ts`・`config.ts`・`industries.ts`、`world/bigTerrain.ts`(`bigHeight` の「川を入れない」引数) | G-1 |
| G-3 | 4(`cargoDelivered`、`townSupply`、`consumeWood`、`got30`) | `industry/industries.ts`、`simulation.ts`(`bus` を渡す数行) | G-2、`sim.bus`(束 A の A0)。`towns.ts` の行は H の PR |
| G-4 | 5(貨物列車、`onFare` の引数を足して型を合わせるだけ。分類を分けるのは E4) | `data/models.ts`、`network/transit.ts`・`trainOps.ts`・`serviceOps.ts`・`fleet.ts`・`routing.ts`、`motion.ts`・`passengerFlow.ts`(引数だけ)、`server/commands/route.ts`、路線の画面 | G-1、束 I の PR 3 のあと(`transit.ts`・`motion.ts` の順番。`trainOps.ts` は I が触らないので関係しない)、`passengerFlow.ts` は I の PR 4 のあと |
| G-5 | 6(産業への出資、`daily`、`investStage`) | `industry/*.ts`、`simulation.ts`(1行)、`server/commands/`、`protocol/industry.ts`、産業の窓 | G-2、束 E の E1(`CAT_CLASS`。`invest` は E1 が表に入れるので、G-5 は表を触らない)、束 A の A0(明細の口)、`sim.isProtected`(束 H の H3)。11の6 |
| G-6 | 8(AI 会社の貨物の路線) | `server/ai.ts`・`ai.test.ts`、`industry/chains.ts`(`freightLegs`) | G-2。G-4 は要らない(AI は貨物バスだけ) |

各 PR は機能の PR なので、版は上げず、CHANGELOG の「未リリース」に1行足す。

## 13. テスト(PT・IT)
- G-1: v1 のセーブを読むと v2 になり、鉄の流れの値がすべて同じ。既存の `industry.test.ts` がそのまま通る。`CHAINS` の各段の貨物が、どれかの産業の出力になっている。
- G-2:
  - 同じ種なら同じ場所・同じ番号になる(区画を見つけた順番に関係ない)。新しい世界で、鉄の流れの置き場所が v3 の前と同じ。
  - 漁港は海から3マス以内だけで、川沿い・湖のそばにはできない。
  - `industry` があるセーブで、道路・建物・線路の上と、鉄の流れの実際の位置の近くに置かない。
  - `industry` がないセーブ(公開サーバーの形)を読むと、鉄の流れと v3 の種類が一度に置かれ、番号が重ならない。
  - 読み直したセーブをもう一度読んでも、v3 の産業が移らない。
- G-3: `cargoDelivered` が、届いた会社・種類・量・行き先で出る。`townSupply` は直近30日に届いた量で決まり、月初めの在庫の減りで変わらない。`consumeWood` は在庫があるときだけ true。
- G-4:
  - 貨物列車で3つの流れを運べる。サーバーの命令で、駅だけの貨物の路線を作れる。乗客の路線に貨物列車を買えない。
  - 分割・併結で積み荷の合計が変わらない。分割したあと、前と後ろの編成が積み荷の配列を共有しない。貨物と乗客の電車は併結できない。
  - 乗客の運賃は `freight=false`、貨物は `freight=true` で `onFare` が呼ばれる。
- G-5: 先に積める期間が30日で終わる。30日運ばれないと倍率が段階0に戻り、運ばれると戻る。出資した会社が守られている日は運ばれない日に数えない。工事中はもう出資できない。現金が足りないと断る。完成で `investStage` が出る。`industryFunders` は同じ会社を重ねずに返し、会社が消えると外れる。純資産は減るが、1日の損益と週間ランキングの利益は変わらない。古いセーブは段階0・工事なしで始まる。
- G-6: 8のテスト。貨物の計画に失敗しても街の組の `failed` に入らない。起動し直したあと `freightRoutes` が貨物の路線の数になる。
- IT(束をまたぐ): 早送りで「食品を運ぶ → 街の段階が上がる(束 H)→ 目標7・8・10 が達成になる(束 J)」が続けて動く。4の R-04・R-05 の比べ方。

## 14. ほかの束との取り決め
- 束 A: お金の動きの明細の書き手に G を足す(`invest_industry`。貨物の売上は `daily_freight` で E が書く)。
- 束 C: R-08 の産業の絵(8種と、出資の段階の設備)と、貨物列車の絵。G は絵がなくても動く形で先に進める。
- 束 E: `CAT_CLASS` の `freight-road`・`freight-rail`・`invest` は E1 が表に入れる(G は表を触らない)。`onFare` は G-4 が5番目の引数 `freight` を足して型を合わせ、受け手の `simulation.ts:214` で `freight-road`・`freight-rail` に分けるのは E4。`fleet.ts` は G-4 が先。
- 束 H: `cargoDelivered` を街の記録に、`townSupply` を成長と `isDeclining` に、`consumeWood` を `growTown` に。`towns.ts` は H が触る。木材の乱数は別の流れにする。`sim.isProtected` は H3 で入る。
- 束 I: `trainOps.ts` は触らない(G だけが触る)。`transit.ts`・`motion.ts` は I の PR 2・3、`passengerFlow.ts` は I の PR 4 が先(00-interfaces 5.3)。
- 束 J: 目標6・7・10 は `cargoDelivered` と `CHAINS`、目標14 は `investStage`(出来事)と `industryFunders(industryId)`(読み込んだときの判定と表示。会社が消えたら `funders` から外す)。

## 15. 決めていないこと(仮のまま進めるもの)
- 2・3・6・8の数字。

次の4つは、確定(ユーザー決定 2027-01-01)。
- 鉄道の専門の AI 会社は、貨物列車を走らせない(8)。
- 地下鉄の駅では貨物を扱わない(5)。
- AI 会社は産業に出資しない(8)。
- INDUSTRY.md の残りの3つ(国策との連動、産業のまわりの人口の伸び、貨物の便の優先度)は、v3 では入れない(11)。
