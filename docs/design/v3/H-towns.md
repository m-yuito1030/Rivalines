# v3 の設計: 束 H「街」

対象の要件: R-09, R-10, R-11, R-12, R-13, R-14, R-47([V3_REQUIREMENTS.md](../../V3_REQUIREMENTS.md))。
正本は [V3_PLAN.md](../../V3_PLAN.md) の5・20(撤去)・24(街の再開発)・30 と、[TOWN_GROWTH_DESIGN.md](../../TOWN_GROWTH_DESIGN.md)。束をまたぐ名前・形・順番は [00-interfaces.md](00-interfaces.md) を正本にし、この文書はそれに合わせる(10章「H 街」の1〜30をすべて反映した)。「仮」の数字は早送りの試験で決め、TOWN_GROWTH_DESIGN.md に書き戻す。

画面の見た目は、UI の試作 `projects/ui-mock/v3画面/B/07_街のニュース.html`(ニュースから移動)と `05_大きな会社.html`(街の窓の再開発)に合わせる。文言は実装の PR で [JAPANESE_RULES.md](../../JAPANESE_RULES.md) の手順で決める(試作の文を正本にしない。00-interfaces の7章)。

## 1. 今のコード(develop-v3 で確かめたこと)
- 街の型は `src/shared/world/town.ts` の `Town`。段階 `tier` は生まれたときに決まり、古いセーブでは無く、人口から求める(`townTier`)。段階の表は `TIERS`(`min`・`max`・`mul`・`radius`・`roads` など)。
- 建物1軒の人口は `POP_PER_LEVEL × popFactorOf × popMul(town)`。`popMul`(town.ts:62)を読むのは5か所: `towns.ts:269` の建てるとき、`roads.ts` の `removeBuilding`、`districts.ts` の建て替えの候補、`sim/world/migration.ts`、`sim/network/passengerFlow.ts`。
- 街の成長は `Simulation.step` が毎 tick `t.nextGrowth` を見て `growTown` を呼ぶ。人口が `TIERS[tier].max` に届くと建物を建てない。地区の建て替えは、まだ終わっていない最初の地区だけが進む(towns.ts:360)。建て替えは `pop < max × 1.05` の間だけ(towns.ts:362)。
- 便の実績 `town.pax` は、乗り降り(`passengerFlow.ts`)と届いた商品(`industry/industries.ts` の `deliver`)で増え、`transit.ts` で毎日0.85倍になる。その日の数は残っていない。
- 1日の締めは `Simulation.step` の0時の枝(simulation.ts:476)。
- ログインは `server/index.ts` の `syncOnline` → `sim.setOnline(ids)`。最後に来た時刻は `server/usage.ts` の `lastAt` にあるが、シミュレーションとセーブには無い。
- 街のニュースは `districts.ts` の `TownNews`(`kind`: plan・start・done・pop)。`Simulation.news` に60件、`server/replicate.ts` で最新20件を送る。画面は `client/ui/townNews.ts`(読むだけ)。知らない `kind` は `default` で「人口」の文になる。
- 街の一覧は、数が変わったときだけ送る(replicate.ts:366)。人口や段階が変わっても送り直さない。
- 道路は `tryExtendRoad`(くじで選んだ道路から、くじの向きに3〜7マス)と `laySegment`。地区の中だけ `extendDistrictRoad` が形を決める。`TIERS.roads` は村でも4,000マス。
- 建てる場所の確かめ `isFree` は、道路・建物・線路・高架・空港を見る。`surfaceBuildingAt` は建物のほか施設(`FACILITY_TILE`)と産業(`industryTiles`)も見つける。`map.owner` は建物のマスにしか入らないので、ほかの街の範囲かどうかは分からない。
- 街の範囲 `TIERS[tier].radius` を直接読むのは、`towns.ts`・`districts.ts`・`publicFacilities.ts`・`hospital.ts:13`(と、束 B で消える `auctions.ts`)。
- 地区の場所の決まり: ほかの地区と2マスあける、中に道路が8マス以上ある(`planDistrict`)。商店街は低い建物を建て替えない(districts.ts:113)。

## 2. データの形(セーブ)
`Town` と `SimState` に「無くてもよい」項目を足す。セーブの版(`SaveHeader.version`)は変えない(街は JSON の中なので、層の形は変わらない)。

```ts
interface Town {
  // 既存の項目は変えない
  /** 今の倍率(R-09)。無いときは TIERS[tier].mul */
  mul?: number;
  /** 段階が上がった直後の移り変わり(R-09・R-10)。30日で消す */
  rise?: { day: number; fromMul: number; fromRadius: number };
  /** 減るときの下限(段階を上げた日に min(TIERS[新しい段階].min, その日の人口) を入れる) */
  floor?: number;
  /** 直近30日の記録(R-10・R-11)。1日1つ。古い順。長さは30まで */
  log?: { pax: number[]; cargo: number[] };
  /** その日の数(締めで log に移して0に戻す) */
  dayPax?: number;
  dayCargo?: number;
  /** 会社ごとの最後に乗せ降ろしをした日(servedBy のため) */
  lastServed?: Record<number, number>;
  /** 一度でも便が通ったか(乗せ降ろしが1人でもあった) */
  everServed?: boolean;
  /** 寂れの数え(R-11)。streak: 続けて「運ばれなかった日」。budget: 減らしてよい人口のたまり。noticed: 減り始めのニュースを出したか */
  decline?: { streak: number; budget: number; noticed: boolean };
  /** 撤去(企画書20)で減った人口のうち、まだ戻っていない分。寂れの下限の計算から外す。街が建物を建てて人口が増えた分だけ減る(6節) */
  razed?: number;
  /** 再開発(R-47) */
  redev?: { owner: number; startDay: number; endDay: number; districtId: number; done: number; investors: number[] };
}
interface SimState {
  /** 会社ごとの最後にログインした日(日の番号)(R-11、00-interfaces の8章) */
  lastLogin?: [number, number][];
  /** 木材で建てる住宅の乱数の状態(12節)。pubRng と同じ扱い */
  woodRng?: number;
}
```

- `log`・`dayPax`・`dayCargo`・`lastServed`・`decline`・`razed` は画面に送らない(10節)。
- 古いセーブを読んだとき(`Simulation` の読み込み):
  - `tier` が無い街は、その時点の `tierOfPop(pop)` を `tier` に書き込んで固定する(段階が人口だけで勝手に変わらないように)。
  - `everServed` は、読み込んだ時点の `pax > 0` で決める。`pax` は届いた商品でも増える(industries.ts:230)ので、貨物だけが届いていた街も「便が通った」側に入る。貨物も運んだ実績なので、このずれは許す。`decline` は `{ streak: 0, budget: 0, noticed: false }` で作る。
  - `mul`・`log` は作らない(初めて要るときに作る)。`lastServed` は、`everServed` を決める街(古いセーブの街)について、その街の停留所に止まる路線を持つ会社ごとに「最後に締めた日」を入れる(PM 決定。古いセーブで守られる会社を落とさないため)。
  - `woodRng` が無いときは、`makeRng(map.seed ^ 0x3c6ef372)` の初めの状態から始める。
  - `lastLogin` が無いときは、サーバーが `server/usage.ts` の `lastAt` から日の番号を求めて `setLastLogin` で入れる(00-interfaces の10章 H-8)。起動したときに全アカウント分を入れる呼び出しは束 A の A4 が入れる(PM 決定)。
- 新しく生まれた街は `everServed = false`、`decline` は初めての締めで作る。
- `log` は1つの街に60個の数。街が数千あっても数百KB で、セーブの大きさへの影響は小さい。

## 3. 1日の締めの中の順番
00-interfaces の6章の7番「街の日の処理」で、`towns.ts` の `townsDayClose(sim, day)` を1回呼ぶ。`simulation.ts` に足すのはこの1行だけ。中の順番は次のとおり。

1. その日の記録: `dayPax`・`dayCargo` を `log` に移す。会社ごとの最後の日 `lastServed` を、束 I の `stopDayCounts(stopId)` から更新する。初めての乗せ降ろしで `everServed = true` にし、`everServed` が false から true に変わったときだけ `townFirstService` を出す(その街で1度だけ。すでに便が通ったことのある街に新しい会社が来ても出さない。PM 決定)。
2. 段階の判定(5節)。上がった街は `townTierUp` を出す。
3. 倍率と範囲を進める(4節)。
4. 寂れの判定と減り方(6節)。
5. 再開発の完成(9節)。
6. 道路の直し(8節)。
7. `DayClose.towns` に入れる街ごとの行を作る(`TOWN_DAY`)。

乱数は、締めのたびに `makeRng((map.seed ^ Math.imul(day + 1, 0x85ebca6b)) >>> 0)` で作る「締め用の流れ」を使う。セーブに入れなくても、再起動の前後で同じ結果になる。区画ごとに回す処理は、日の番号から始める区画を決める。同じ条件の街が並んだときは街の番号の小さい順にする。

## 4. R-09 倍率を30日かけて上げる
- `popMul(t)` は `t.mul ?? TIERS[townTier(t)].mul` を返す。5か所の呼び出しは変えない。
- 段階を上げるとき(5節)は、`tier` を上げる前に `fromMul = popMul(t)` と `fromRadius = townRadius(t)` を取り、`tier` を上げたあと、すぐ `t.mul = fromMul` を入れる。これを入れないと、`tier` が変わった瞬間に `popMul` が新しい段階の値を返し、人口と建物の数が合わなくなる。`rise = { day, fromMul, fromRadius }` を置く。
- 締めの3番で、`rise` のある街だけ: 進み具合 `p = min(1, (day - rise.day) / 30)`。新しい倍率 `m = fromMul + (TIERS[tier].mul - fromMul) × p`。`town.pop *= m / t.mul` で人口を同じ割合で掛け直してから `t.mul = m`。`p = 1` で `mul` と `rise` を消す(表の値に戻す)。
- 建物はすべて同じ倍率なので、掛け直したあとも、建物から数え直した人口と合う。小数の足し引きの誤差は残るので、テストは「差が1人以内」で確かめる。
- 人口が小数になる。人口をそのまま出している所を丸めて出す: `src/client/main.ts:953`、`src/client/watch/main.ts:210`、`statsPanel.ts:104`、`infoPanel.ts:726`(H1 の PR で直す)。
- 村から街へは倍率が同じ1なので、人口は変わらない(範囲と建物の高さだけが変わる)。

## 5. R-10 段階が上がる
### その日の数と直近30日
- `passengerFlow.ts` の `t.pax += n` の隣で `t.dayPax += n`(毎 tick に増えるのはこの足し算だけ)。
- 届いた貨物は、`sim.bus` の `cargoDelivered` を受け、`to.kind === 'town'` の分を `dayCargo` に足す(00-interfaces の5.1)。受け取る処理は足し算だけにする。
- 締めの1番で `log.pax`・`log.cargo` の後ろに足し、30を超えたら前を捨て、`dayPax`・`dayCargo` を0に戻す。

### 上がる条件(締めの2番)
寂れていない街(`isDeclining` が false)で、次をすべて満たすと候補にする。
- `pop >= TIERS[tier].max × 0.95`(仮)。
- `log` が30日分そろっている(v3 に更新してから30日は上がらない)。
- `log.pax` の平均が `PAX_NEED[tier]` 以上(仮。試験で決める)。
- `tier >= 1` なら、`log.cargo` の合計が `CARGO_NEED[tier]` 以上(仮)。村から街へは貨物の条件なし。
- 首都へ上がるときは、同じ区画(`TOWN_REGION` = 1024)に首都がない。
- 区画ごとに、その日上がる街は1つまで。候補が多いときは、条件を超えた割合の大きい街を先にし、同じなら街の番号の小さい順。

上がったら、4節のとおり倍率を置き、`floor = min(TIERS[新しい段階].min, pop)` を入れ、`townTierUp { townId, from, to, day }` を出す。村から街に上がった直後は人口が街の最低人口(1,000人)より少ないことがあるので、下限は `floor` を使う(6節)。段階が上がったときのニュース `tier` と減り始めのニュース `decline` は H4 で出す(PM 決定。H4 より前の画面は知らない種類の記事を「人口」の文で出すため)。

### 範囲を広げる
- `townRadius(t)` を `town.ts` に作り、`TIERS[tier].radius` を直接読んでいる所(`towns.ts`・`districts.ts`・`publicFacilities.ts`・`hospital.ts:13`)をこれに替える。`rise` の間は `fromRadius` から新しい範囲まで、4節と同じ進み具合で広げる。
- ほかの街とぶつからない決まり: 道路も建物も、ほかの街の範囲(`townRadius`)の中と、ほかの街の中心から10マス(仮)以内には置かない。「ほかの街の範囲の中」は、そのマスがほかの街の範囲の中にあり、かつ範囲に対する割合(中心からの距離 ÷ 範囲)で自分の街より深いこととする(首都の範囲の中に生まれた村も、自分の中心のまわりには育てるように。PM 了承)。`map.owner` は建物のマスにしか入らないので、街の位置から判定する。街の位置の索引(区画ごとの街の一覧)を締めの初めに1回作り、近くの街だけを見る。
- 施設・産業・本社と大型建設事業は `surfaceBuildingAt` で見つかる(施設は `FACILITY_TILE`、産業は `industryTiles`、本社と大型建設事業は 00-interfaces の4.1 で `STRUCTURE_TILE` を載せる約束)。プレイヤーの物は壊さない。
- 隣の街とぶつかって建てられないときは、そのまま。再開発(9節)で上限を上げる道が残る。

## 6. R-11 寂れる
### 守られる会社(00-interfaces の8章)
- サーバーは、会社がつないだときと1日の締めの前に `sim.setLastLogin(id, day)` を呼ぶ。`day` は現実の日付から求めた日の番号で、サーバーが渡す(シミュレーションの中では現実の時刻を読まない)。この2つの呼び出し(つないだとき・締めの前)は H3 が `server/index.ts` に入れる。起動したときの全アカウント分は束 A の A4(PM 決定)。`server/index.ts` を触る順番は 00-interfaces の5.3(H3)。
- 守るかどうかは `sim.isProtected(id, day)` の1か所で決める: 最後のログインから14日以内なら守る。
- `Simulation` は、その日に一度でもつないだ会社 `onlineToday` を持つ。`setOnline` で足し、締めの初めに、その時点でつないでいる会社を入れ直してから使い、締めの終わりに空にする(日をまたいでつなぎっぱなしの会社を落とさない)。
- サーバーを再起動したその日は、`onlineToday` が空から始まるので、多くの会社が「つないでいなかった」側に入り、守られる。その日を数えない側に寄るので、街が余計に寂れることはない。

### 1日の分け方(締めの4番)
その日の `dayPax + dayCargo`(締めの1番で log に移す前の値を取っておく)で分ける。
- 運ばれた日: `SERVED_MIN[tier]`(仮)以上。`streak = 0`、`noticed = false`。
- 数えない日: その街で乗せ降ろしをしたことのある会社(`lastServed` をすべて見る。30日で区切らない。ゲームの30日は現実の約15時間で、14日の守りが効かなくなるため。PM 決定)で、今もその街の停留所に止まる路線を持つ会社のうち、`onlineToday` に入っていなくて `isProtected` が true の会社が1社でもある。`streak` はそのまま。
- 運ばれなかった日: それ以外。`everServed` が true の街だけ `streak += 1`。停留所をすべてなくした街(どの会社も来なくなった街)は、守られる会社がいないので、普通に数える。

### 寂れの判定 `isDeclining(town)`
- `streak >= 30 × (1 + 0.5 × 食品の割合)`(仮)で true。食品の割合は束 G の `townSupply(townId, 'food')`(0〜1)。食品が届いている街は、寂れ始めるまでの日数が延びる。
- 判定は1か所にまとめ、ほかの束(J の目標・均衡、再開発の確かめ)もこれを使う。
- 寂れている間は、`growTown` で建物を建てず、地区の建て替えも止める(次の成長の時刻だけは決め直す)。

### 減り方
- `isDeclining` の街は、毎日 `budget += pop × 0.01 × (食品が届いていれば 0.5、なければ 1)`(仮)を足す。
- 壊す建物の選び方: `town.roads` の隣のマスから40個(仮)をくじで選び、停留所・駅の乗り降りできる範囲(`CATCH`)の外にある建物のうち、人口が `budget` 以下のものから、街の中心からいちばん遠いものを1軒選ぶ。1軒も無ければ、その日は壊さず `budget` を次の日へ持ち越す(1日1%の上限が外側の建物1軒の人口より小さいときも、たまってから壊す)。
- 壊したら `budget` から、その建物の人口を引く。1日に壊すのは1軒まで(仮)。
- 下限: `pop` が `floor ?? TIERS[tier].min` を下回る建物は壊さない。段階は下げない。
- 壊すのは `roads.ts` の `removeBuilding`(人口の計算は今どおり)。空き地に戻る。空き家の絵は作らない。
- 減り始めた日に1度だけニュース `decline` を出し、`noticed = true` にする。また運ばれて `streak` が0に戻ったら `noticed = false`。

### 撤去で減った人口(企画書20)
- `sim.bus` の `buildingDemolished { townId, pop, cause: 'center' }` を受け、`razed += pop` を足す。
- 会社が建てたもので減った人口は、寂れとは別に扱う。寂れの下限の確かめは `pop + razed` で行い、撤去で最低人口を下回ってもよい(会社が自分で壊したため)。段階は下げない。
- 街が建て直して人口が戻ったら、戻った分だけ `razed` を減らす(ユーザー決定 2027-01-01)。寂れの下限は、戻った分だけ元に戻る。
  - 減らすのは、街が建物を建てて人口が増えたとき: `growTown` で建てたとき、木材の住宅(`tryPlaceHouse`)、地区の建て替えで人口が増えたとき。`razed = max(0, razed − 増えた人口)`。
  - 倍率(4節の `mul`)が上がって人口が増えた分は、建て直しではないので減らさない。寂れで壊した分も `razed` には足さない。
  - 建てた場所は問わない(壊した場所に建て直さなくても、街の人口が戻れば減らす)。
  - `razed` が0になったら、項目を消す(セーブを小さくする)。

### 問い合わせの関数(00-interfaces の5.2)
- `townOfTile(x, y): number`(0 は街なし): 停留所のマスならその `Stop.townId`、建物のマスなら `map.owner`、空き地なら5節の街の位置の索引で、範囲(`townRadius`)に入る街のうち中心にいちばん近い街。どれにも入らなければ0。
- `servedBy(townId, days = 30): number[]`: その街の `lastServed` のうち、最後の日が `今日 - days` より後の会社の番号を、番号の小さい順に返す。
- `isDeclining(town)`: 上の「寂れの判定」のとおり。

## 7. R-12 ニュースから街へ移動
- `TownNews` に `townId?: number`・`x?: number`・`y?: number`(移動する先のマス)を足し、`kind` に `tier`(上がった段階を `n` に)・`decline`・`redevStart`・`redevDone` を足す。束 I の `accident`(踏切事故)も同じ形で入る。
  - 地区の記事(plan・start・done)は地区の中心、人口・段階・寂れの記事は街の中心、再開発は再開発の地区の中心。
  - `x`・`y` の無い古い記事は、今どおり読むだけ。
- `pushNews` は、今の60件のほかに、`sim.records.push({ kind: 'townNews', townId, ... })` で DB に渡す(00-interfaces の1.2。テーブルへの書き方は束 A)。
- 通信: `replicate.ts` で送るニュースの形に、無くてもよい項目が増えるだけ。古い画面は知らない `kind` を「人口」の文で出してしまうので、`newsText` の `default` を `pop` だけにして、知らない `kind` は出さない。
- 画面(`townNews.ts`): `x`・`y` のある記事を押せるようにし、押すと束 D の `navigate` で地図をそのマスへ動かす。スマホでは、動かしたあとニュースの画面を閉じる(`navigate` の約束に従う)。試作 B の07のとおり、押せる記事には目印を付ける。
- `TOWN_DAY`(街の推移)は、締めの7番で作る行を `DayClose.towns` で渡す(00-interfaces の1.4)。`records` には積まない。

## 8. R-13 街の大きさで道路の形を変える
### 計画
- 新しいファイル `src/shared/world/roadPlan.ts` に `planRoads(map, town): PlannedSeg[]` を作る。中心・段階・範囲・世界の種だけから決まるので、同じ種なら同じ計画になる。セーブには入れず、街ごとに `WeakMap` に覚え、段階か範囲が変わったら作り直す。
- 形(数字はすべて仮)
  - 村: 中心を通る街道を1〜2本、範囲の端まで。路地は街道から直角に3〜4マス、6マスおき(「3マス未満の行き止まりは引かない」に合わせ、2マスの路地はやめた)。
  - 街: 中心から東西南北の大通りを範囲の端まで。路地は大通りから直角に、5マスおきに平行にそろえる。
  - 都市・特大都市・首都: 中心から範囲の3分の1は4マスおきの碁盤の目。その外は街と同じ。
- 区間には順位を付ける。大通り(街道)が先、路地はあと。段階が上がって範囲が広がったら、大通りの延長が先に引かれる(企画書30)。
- 地区(`districts`)の長方形の中は計画に入れない。地区は今の `extendDistrictRoad` のまま。

### 引き方
- `tryExtendRoad` を `tryPlanRoad` に替える。計画のうち、まだ引いていない区間で、今の道路につながるものを、順位・中心からの近さの順に1つ選ぶ。次に見る位置を街ごとに `WeakMap` に覚え、毎回計画を最初からなめない(セーブには入れない。再起動のあとは最初から見直す)。
- 引く前に、区間を最後まで通れるか確かめる(`canConnect` を順に見る)。大通りが坂や川で進めないときは1マスずらした線を試し、それもだめならその区間を「引けない」と覚えて飛ばす。3マス未満で終わる区間は引かない。
- 古い道路と並ぶ区間は引かない: 区間の両側2マス以内(あいだが3マス未満)に平行な道路がある区間は飛ばす。
- 会社の線路を横切ってよい(ユーザー決定)。横切れるのは、プレイヤーが道路を引くときと同じ決まり(`tileRules.ts`)で踏切にできるマスだけ。横切ると、道路をつなぐ `roads.ts` の `connect` の中で `map.onCrossing` のフックが呼ばれ、`Simulation` がそれを `sim.bus` の `crossingAdded { x, y }` につなぐ(00-interfaces 5.1。束 I が踏切の一覧と、走っている電車の次の踏切を作り直す)。束 H は自分で `crossingAdded` を出さない。高架・駅・分岐など踏切にできないマスでは止める。
- 会社の道路(`infraOwner` が0でない)・施設・ほかの街の範囲(5節)は壊さず、そこで止めるか避ける。会社の道路に当たったら、今どおりつなぐ。
- `TIERS.roads` を範囲の広さに合わせて決め直す(例: 範囲の円の面積の25%・仮)。試験で決める。
- 建物の建て方(道路に面した空き地)は変えない。

## 9. R-14 今ある道路を少しずつ直す
- 締めの6番で、1つの街につき1か所まで。街が多いワールドで重くならないよう、1日に直す街は区画ごとに数か所(仮)までにし、日の番号から始める区画を決めて順に回す。
- 候補(`town.roads` から、締め用の乱数で60マスほど見る。街全体はなめない)
  - 3マスより短い行き止まりの切れ端。
  - 計画の線から外れていて、あいだが3マス未満の平行な道路がある道路の片方。
  - 1マスの区画を作っている道路。
- 壊さないもの
  - 会社の道路(`infraOwner` が0でない)。
  - 路線の経路が通る道路。`transit` に、路線を作る・変える・消すときに作り直す「経路が通る道路のマスの集合」を持たせ、直すたびには調べない(経路を変える処理は束 I・G も触るので、作り直しの呼び出しの場所を H6 の PR で合わせる)。
  - 停留所・駅・施設・本社と大型建設事業に面した道路。
  - 踏切のマス。
  - 壊すと道路がつながらなくなる道路(壊す区間の両端が、30マス以内のほかの道でつながっているかを幅優先で確かめる。切れ端の行き止まりは確かめなくてよい)。
- 道路だけを壊す(`disconnect`)。建物は壊さず、人口も変わらない。直したあとは8節の決まりで引き直される。ニュースにはしない。

## 10. 画面への街の送り方
- 今は街の一覧を、数が変わったときだけ全部送っている(replicate.ts:366)。v3 では段階・倍率・範囲・再開発が日の単位で変わるので、`Simulation` に `townsVer` を持ち、締めでどれかの街の `tier`・`mul`・`rise`・`floor`・`redev`・名前・`everServed` が変わったら1つ上げる(`everServed` は束 J の過疎地の印が画面で使うため)。サーバーは、街の数か `townsVer` が変わったときに一覧を送る(1日に1回ほど)。
- 送る項目から `roads`(今どおり空)、`log`、`dayPax`、`dayCargo`、`lastServed`、`decline`、`razed` を外す。画面が要る「寂れているか」は `declining: boolean` だけを付けて送る。
- 人口は今どおり、ほかの送信で届く値を使う(この節では変えない)。

## 11. R-47 街の再開発
### 頼む
- 命令 `requestRedevelopment { townId }` を `server/commands/` に足す(型は `src/shared/protocol/towns.ts` に置き、`protocol.ts` には束 H の区切りに1行足す。00-interfaces の7章)。サーバーで確かめること:
  - 頼む会社の停留所か駅がその街にある。
  - 寂れていない(`isDeclining` が false)。
  - その街に進行中の再開発がない(1つの街で同時に1つ。他社の工事中は、画面に「完成を待つ」理由を出す)。
  - その街の完成した再開発が3回(仮)未満。
  - 現金が足りる。金額は段階で決める(街5億円、都市20億円、特大都市50億円、首都100億円・仮)。村は頼めない(企画書24の金額の表に村がないため。PM 判断で確定)。
  - 駅前に地区を置ける(下の「場所」)。置けなければ「駅の周りに場所がありません」で断る。
- 支払いは `pay('invest', 金額)` と明細 `invest_redevelopment`(00-interfaces の2.2・2.3)。純資産は減るが、1日の損益・決算・週間ランキングの利益には数えない(ユーザー決定)。economy.ts を触るのは 5.3 の H7 の番。払ったお金は返さない。取り消しの機能は作らない。

### 場所
- 頼んだ会社の、その街の中心にいちばん近い停留所・駅を真ん中にした長方形(種類ごとの大きさ。都市以上はオフィス街、街は商店街の大きさ)。
- 今の `planDistrict` の決まり(ほかの地区と2マスあける、中に道路が8マス以上)をそのまま使う。合わなければ、その会社のほかの停留所・駅で試す。

### 地区の仕組みに載せる
`District` に `redev?: true` を足し、再開発の地区は今の地区と次の点で分ける。
- 完成は軒数ではなく日数: `redev.endDay`(頼んだ日からゲームの30日・仮)に完成。軒数の目標は見ない。
- 進む順: 今は「終わっていない最初の地区」だけが進む(towns.ts:360)ので、再開発の地区はそれとは別に、毎回の成長で先に1歩進める。
- 建て替えの対象: 種類によらず、その段階の一番高い建物より低い建物をすべて建て替えの候補にする(商店街の「低い建物は建て替えない」は、再開発の地区には使わない)。
- 人口の上限: 再開発の地区の建て替えは `pop < 上限 × 1.05` の確かめに、下の上がった上限を使う。
- ニュース: 地区の plan・start・done は出さず、`redevStart`・`redevDone` だけを出す(二重にしない)。
- 工事中の印は `District.state = 'building'`。囲いの絵は地区の外周に束 C が描く(00-interfaces の4.2・4.3)。`map.construction` は使わない。

### 完成
- 締めの5番で、`endDay` を過ぎた再開発を完成にする: `state = 'done'`、`redev.done += 1`、頼んだ会社を `investors` に足し、ニュース `redevDone` と `redevelopmentDone { townId, districtId, companyId, day }` を出す。
- 人口の上限を `TIERS[tier].max × (1 + 0.1 × done)`(仮)にする。`growTown` の上限の確かめをこの値に替える。段階が上がる条件(5節)は、上げる前の `TIERS[tier].max` で見る。首都の数の制限は5節のまま(上限を上げても首都は増えない)。
- 工事中に頼んだ会社が消えても、工事は続けて完成させる(払い済みのため)。`investors` には会社の番号のまま残し、名前の出し方は束 D の街のランキングに任せる。
- 街のランキングの出資した会社の表示は、束 D が `investors` を読んで出す。

## 12. 束 G から受けるもの(食品と木材)
- 食品の効果の式は H が決める(PM 決定。束 G は `townSupply` を用意するだけ)。R-04 の「30日の人口の伸びが大きく、寂れ始めるまでの日数が長い」をこの2つで満たす。
  - 成長: `growTown` のあとの `scheduleNext(town, now, rng, bonus)`(towns.ts:380)の `bonus` に、`0.5 × townSupply(townId, 'food')`(仮)を足す(今の病院の `hospitalGrowth(...).bonus` に足す)。
  - 寂れ: 6節の `isDeclining` の式(`streak >= 30 × (1 + 0.5 × 食品の割合)`)と、減り方(食品が届いていれば 0.5 倍)。
- 木材: `growTown` で建物を1つ建てたあと、`consumeWood(town)` が true なら、住宅をもう1つ建てる `tryPlaceHouse` を呼ぶ。この1回はゲーム全体の乱数(`this.rng`)を使わず、木材用の別の流れ `woodRng` を使う。木材の無いワールドで街の育ち方が変わらないようにするため。
  - 作り方とセーブは今の `pubRng`(simulation.ts:55・212・263・404)と同じにする: コンストラクタで `makeRng(map.seed ^ 0x3c6ef372)` から作り、`state()` で `woodRng: this.woodRng.getState()` を書き、読み込みで `restore.woodRng` があれば `setState` する。無ければ初めの状態のまま(2節)。
- `towns.ts` に食品・木材の行を足すのは H の PR(00-interfaces の5.3)。G は関数を用意するだけ。

## 13. 処理の重さ(企画書10)
- 毎 tick に増えるのは、`dayPax` への足し算と、`cargoDelivered` を受けての `dayCargo` への足し算だけ。
- ほかはすべて1日の締めで行う。締めで増える仕事は、街ごとに数十の数の計算、停留所を1回なめる(`stopDayCounts`)、街の位置の索引を作る、寂れている街ごとに40マス、道路を直す街ごとに60マス程度。
- `tryPlanRoad` は次に見る位置を覚え、計画を毎回なめない。
- PR ごとに、`server/loadtest.ts` で1日の締めにかかる時間と、毎 tick の時間の前後を測って書く(R-58)。

## 14. 文言と9言語
- 新しいニュースの文(段階が上がった、人口が減り始めた、再開発が始まった・完成した)、再開発の画面、断る理由の文。
- 日本語は試作 B の直したあとの文を参考に、JAPANESE_RULES の手順で決め、`docs/japanese-review/` に記録する。9言語の訳を足す。キーは D1 で作る束 H の見出しの下に足す。

## 15. テスト(PT・IT で使う項目)
単体(早送りのテスト。`towns.test.ts` などに足す)
- R-09: 倍率が30日かけて上がり、毎日、建物から数え直した人口と `pop` の差が1人以内。段階を上げた日に人口が跳ねない。`mul` の無い古い街の人口が読む前と同じ。
- R-10: 同じワールドで、運び続けた村は街に上がり、運ばない村は上がらない。同じ段階・同じ人口の街で、貨物を届けた街は上がり、届けない街は上がらない。30日分の記録がそろうまで上がらない。区画に首都があると首都に上がらない。1日に区画で1つまで。範囲が30日かけて広がる。広がった範囲で、ほかの街の範囲とプレイヤーの物の上に建てない。
- R-04・R-05 との比べ: 同じ段階・同じ人口の街で、食品を届けた街は寂れ始めるまでの日数が長い。木材を届けた街は30日に建つ住宅が多い。
- R-11: 運ばないと30日後から減る。運ばれた日で `streak` が0に戻る。守られている会社がつないでいない日は数えない。最後のログインから14日を過ぎると数える。停留所をすべてなくした街は数える。下限で止まる(村から上がったばかりの街は `floor`)。1日に人口の1%より多く減らない(たまってから壊す)。一度も便が来ていない街は減らない。乗り降りできる範囲の建物を先に壊さない。寂れのニュースは1度だけ。寂れている間は建たない。
- 撤去: 車両センターの撤去で減った人口は寂れに数えず、最低人口を下回ってもよい。
- 撤去のあとの建て直し: 撤去で `razed` が 120 の街で、`growTown` が人口 50 の建物を建てると `razed` は 70、次に 90 の建物を建てると 0 になり(負にならない)、項目が消える。木材の住宅と地区の建て替えで増えた分も減る。倍率が上がっただけの日は減らない。`razed` が減ったあとは、寂れの下限が `pop + razed` の新しい値で確かめられ、`razed` が0に戻ると、撤去の前と同じ下限で壊すのが止まる。
- R-12: 新しい記事に場所が入る。場所の無い古い記事を読める。知らない種類の記事を古い画面が「人口」の文で出さない。
- R-13: 隣り合う平行な道路ができない。範囲の外に道路が出ない。3マス未満の行き止まりができない。同じ種なら同じ道路。大通りが進めないとき1マスずらす。段階が上がると大通りが先に延びる。プレイヤーの道路・施設を壊さず、プレイヤーの道路にはつながる。会社の線路を横切ると踏切になり `crossingAdded` が出る。道路の数が段階の上限を超えない。
- R-14: 直したあとも道路がつながる。会社の道路・路線の通る道路・停留所と施設に面した道路・踏切が残る。
- R-47: 1つの街で同時に1つ、3回まで。寂れている街、村、自社の停留所の無い街、お金の足りない会社は断られる。30日で完成し、上限が上がる。首都の数は増えない。払ったお金は返らず、純資産は減り、週間ランキングの利益には数えない。頼んだ会社が消えても完成する。地区のニュースと二重にならない。
- 決定性: 同じセーブから同じ日数を進めると、再起動を挟んでも同じ街になる。
- 古いセーブ: v2 のワールドの控えを読み、人口・建物・`pax`・道路・ニュースが読む前と同じ。

結合(IT)
- 束 G の `cargoDelivered` が街の記録に足され、段階の条件に効く。`townSupply`・`consumeWood` が効く。
- 束 J が `townTierUp`・`townFirstService`・`redevelopmentDone` を受け取る。
- 束 A の DB に `TOWN_NEWS`(records)と `TOWN_DAY`(DayClose.towns)が書かれる。
- 束 I が `crossingAdded` で街の踏切を一覧に入れ、電車が止まる。
- 束 F の撤去の `buildingDemolished` が `razed` に入る。
- 画面: ニュースを押すと地図が動く(パソコン・スマホ)。街の窓から再開発を頼め、工事中に囲いの絵が出る(R-65 のあと)。
- 早送りで村・街・都市・首都を育て、前と後の地図の絵を PR に貼る(R-13)。

## 16. PR の分け方と順番
| PR | 中身 | 主に触るファイル | 前に要るもの |
|---|---|---|---|
| H1 | R-09(倍率、`tier` の固定、人口の丸め) | `town.ts`、`towns.ts`(`townsDayClose` の枠)、`simulation.ts`(1行)、人口を出す4か所 | 束 A の A0(`sim.bus` の登録の場所、締めの枠) |
| H2 | R-10 の記録と条件、範囲、ほかの街とぶつからない決まり、画面への送り方(10節) | `town.ts`、`towns.ts`、`passengerFlow.ts`(1行)、`publicFacilities.ts`・`districts.ts`・`hospital.ts`(範囲の読み替え)、`replicate.ts` | H1。束 G の `cargoDelivered`。`passengerFlow.ts` の1行は束 I の PR 4 のあと(00-interfaces 5.3) |
| H3 | R-11(最後のログイン、寂れ、撤去の人口、食品の効果) | `towns.ts`、`simulation.ts`、`server/index.ts`(つないだとき・締めの前の `setLastLogin` の呼び出し。5.3 の順番) | H2、束 A の A0(`usage.lastDay`)、束 I の `stopDayCounts`、束 G の `townSupply` |
| H4 | R-12(ニュースの場所と移動、records) | `districts.ts`、`townNews.ts`、`newsPanel.ts`、i18n | H2。束 A の A0(`records`)、束 D の `navigate` |
| H5 | R-13(道路の計画、踏切)と木材の1行 | 新規 `roadPlan.ts`、`towns.ts` | H2。束 I の踏切の決まり、束 G の `consumeWood` |
| H6 | R-14(道路の直し) | `roadPlan.ts`、`towns.ts`、`transit.ts`(経路のマスの集合) | H5。`transit.ts` は束 I の PR 3 と G-4 のあと(00-interfaces 5.3) |
| H7 | R-47(再開発) | `towns.ts`、`districts.ts`、`economy.ts`(5.3 の番)、`server/commands/`、`protocol/towns.ts`、街の窓 | H3、H4、束 E の E1(`CAT_CLASS`。表は触らない)。囲いの絵は束 C の R-65(後からでもよい) |

- `towns.ts` は H だけが触る(00-interfaces の5.3)。H の中でも順に出し、並行させない。
- ほかの束と重なるファイル(00-interfaces の5.3): `transit.ts` は束 I の PR 3 と G-4 のあと(H6)。`passengerFlow.ts` は束 I の PR 4 のあと(H2)。`economy.ts` は E1 のあとで、関数を足すだけにする(H7)。
- `simulation.ts` に足すのは、締めの7番の `townsDayClose(...)` の1行と、`setLastLogin`・`isProtected`・`onlineToday` だけ。

## 17. 決めたこと・閉じたこと
- 村は再開発を頼めない(PM 判断で確定)。
- 街の道路は会社の線路を横切ってよい(ユーザー決定、2027-01-01)。
- 再開発への出資は純資産は減るが、損益・決算・週間の利益に数えない(ユーザー決定、2027-01-01)。
- 施設・産業のマスが見つかるか(前の版の14節): 閉じた。施設は `FACILITY_TILE`、産業は `industryTiles`、本社と大型建設事業は `STRUCTURE_TILE` で `surfaceBuildingAt` に載る。
- 撤去で最低人口を下回ってよい(会社が自分で壊したため。段階は下げない)。
- 撤去で減った人口(`razed`)は、街が建て直して人口が戻った分だけ減らす。寂れの下限が元に戻る(ユーザー決定、2027-01-01)。
- `PAX_NEED`・`CARGO_NEED`・`SERVED_MIN`・食品の効果の倍率などの「仮」の数字は、早送りの試験で決め、TOWN_GROWTH_DESIGN.md に書く。
