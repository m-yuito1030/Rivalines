# v3 の設計: 束 F 車両センター(R-42, R-43)

2027-01-01 作成。企画書 [V3_PLAN.md](../../V3_PLAN.md) の20と、要件 [V3_REQUIREMENTS.md](../../V3_REQUIREMENTS.md) の R-42・R-43 をプログラムに落とした設計。コードは develop-v3(f0d48ab)で確かめた。

## 1. 目的と範囲
- R-42: 地上の車両センターを、街の建物と坂がある所にも建てられるようにする。「ここに建てる」で範囲の建物を撤去し、地面を出入口の高さにそろえてから線路を敷く。番線を後から増やすときも同じ。
- R-43: 番線を広げる側を左右から選べるようにする(地上と地下)。古いセーブは右側として読む。
- 範囲外: 車両センターの絵(束 C)、道具の小窓の置き場所と見た目(束 D、15)、街の衰退の数え方(束 H)。

## 2. 今のコード
| 場所 | 役目 |
|---|---|
| `src/shared/world/vehicleCenter.ts` | 形(`CenterShape`: rot・tracks・cars)、局所座標→地図の座標(`centerTile`)、梯子の向き(`ladderDir`)、範囲(`centerTiles`・`sidingTiles`)、建てられない理由(`centerBlocked`)、線路を敷く(`layCenterTrack`)、費用(`centerCost`・`trackCost`) |
| `src/shared/sim/network/centerOps.ts` | 建てる(`add`)、番線の増減(`addTrack`・`removeTrack`)、場所の索引、電車の出し入れ |
| `server/commands/fleet.ts` | 命令 `buildCenter`・`centerTracks`。費用の確認と支払い |
| `src/client/app/centerPicker.ts`、`index.html` の `#centerOpts` | 道具の画面(番線の数・長さ・向き・出入口を反対に・建設費・ここに建てる) |
| `src/client/main.ts` 219行 | 画面側の `check`(`transit.centers.blocked`) |
| `src/client/render/transitLayer.ts` 1170〜1188行 | 車両センターの描画で `centerTile` を使う |
| `src/shared/sim/network/transit.ts` 748行 | 出入口の次のマス(`yardOf`)で `centerTile` を使う |
| `src/shared/world/roads.ts` `removeBuilding` | 街の建物の撤去。人口を引き、2×2・3×3 の建物はまるごと消し、建設中の印も消す。公共の施設は断る |
| `src/shared/world/terraform.ts` `setLevel` | 1マスの高さを変える。道路・線路・建物があるマスは変えない |
| `src/shared/sim/economy/economy.ts` `PRICES.terraform` | 整地 1マス1段 800円 |

今の局所座標は「u = 出入口から奥へ、v = 右へ」で、右は `(rot + 1) & 3` に固定されている。

## 3. データとセーブ
- `CenterShape` に `left?: true` を足す。左に広げるときだけ持つ。ないときは右。
  - 古いセーブの車両センターは `left` を持たないので、そのまま右として読める。読み込みの変換は要らない。
  - `validCenterShape` は `left` が `undefined` か `true` のときだけ通す。
  - `CenterOps.add` は形を写すときに `left` も写す(今は rot・tracks・cars だけを写している)。
- 撤去・整地の結果は地図そのもの(建物・高さ・人口)に残るので、新しく保存するものはない。
- 通信: 命令 `buildCenter` の `shape` に `left` が乗るだけ。`protocol.ts` の型は `CenterShape` を参照しているので、型の追加は `vehicleCenter.ts` だけで済む。返事の `msg` に費用の内訳を入れる。
  - `Depot` は差分で画面に送られる。`center.left` もそのまま届く。

## 4. 左右(R-43)
- 右の向き `side(rot, left) = left ? (rot + 3) & 3 : (rot + 1) & 3` を1か所に作り、`centerTile`・`ladderDir` はこれを使う。
- `centerTile(x, y, rot, u, v)` は引数を形に変える: `centerTile(x, y, s, u, v)`(`s` は `CenterShape`)。呼んでいる所は5か所(上の表)。テストの `server/vehicleCenter.test.ts` も直す。
  - 描画(`transitLayer.ts`)と `yardOf` は、`d.center` をそのまま渡す。
- 番線を増やすときは `d.center.left` を引き継ぐ(`{ ...d.center, tracks: k + 1 }` なので自然に引き継がれる)。
- 画面: 「向きを回す」「出入口を反対に」の横に「左右を反対に」を足す(`cMirror`)。押すと `shape.left` を切り替える。左右と向きの組み合わせで8通りになる。

## 5. 撤去と整地(R-42)
### 5.1 計画を作る関数(新規、共有)
`vehicleCenter.ts` に `planCenterSite(map, x, y, tiles, occupied)` を足す。サーバーと画面の両方で使う。

返すもの:
```ts
interface CenterSitePlan {
  reason?: string;          // 建てられない理由(あれば下は空)
  level: number;            // そろえる高さ(出入口のマスの高さ)
  buildings: [number, number][]; // 撤去する建物の基準のマス(2×2・3×3 は1つとして数える)
  buildingTiles: [number, number][]; // 撤去で空くマス(範囲の外にはみ出す分も含む。表示用)
  steps: number;            // 整地の段数の合計(各マスの |高さ − level| の和)
  levelTiles: [number, number][]; // 高さを変えるマス(表示用)
  cost: { demolish: number; terraform: number }; // 撤去 = 建物の数 × 1万円(仮)、整地 = steps × 800円
}
```

断る条件(今の `centerBlocked` の地上の分を置き換える):
- 範囲外のマス。
- 出入口のマスが水(高さ0)。範囲のどこかが水。
- 道路・線路・橋とトンネル・空港・高架の上(`road`・`rail`・`span`・`air`・`over`)。理由は今と同じ「建物・道路・線路などがあります」を「道路・線路・橋などがあります」に分ける。
- 駅・停留所・車両基地(`occupied`)。
- 施設のマス(`FACILITY_TILE`)。公共の施設、他社の施設に加え、**自社の施設と、売りに出ている施設も断る**(仮)。企画書20は「他社の施設・公共の施設」としか書いていないが、自社の施設を1万円で黙って壊すと損が大きいため。理由は「施設があります。先に売却するか撤去してください」。
- 産業の敷地(`industryTiles`)。
- 撤去する建物の、範囲の外にはみ出したマスに道路などがあっても問題はない(建物だけを消す)。

撤去する物: `building` が施設以外のマス(家・オフィス・団地・建設中の建物)。基準のマスは `removeBuilding` と同じ方法(`fillerAnchorOffset`)で求め、重ねて数えない。

整地: 範囲のマスの高さを `level` にそろえる。撤去したあとのマスで行う(撤去する前は `setLevel` が建物で断るため)。範囲の外のマスの高さは変えない。

### 5.2 建てる順番(サーバー、1度の命令の中で)
`CenterOps.add`(地上のとき):
1. 形を確かめる。`planCenterSite` で計画を作る。理由があれば断る(地図は変わらない)。
2. 呼び出し側(`fleet.ts`)が、合計 = 建設費 + 撤去 + 整地 を払えるか確かめる。足りなければ断る(地図は変わらない)。
   - そのため `add` を「計画」と「実行」に分ける: `planAdd(x, y, shape)` → `{ plan, cost }`、`commit(x, y, shape, plan)`。`fleet.ts` は `planAdd` → 支払いの確認 → `commit` → 支払いの順にする。命令は1つの tick の中で続けて動くので、計画と実行の間に地図は変わらない。
3. 撤去: `buildings` の各マスで `removeBuilding`。人口は `removeBuilding` が引く。
4. 整地: `levelTiles` の各マスで `setLevel(map, x, y, level)`。
5. 線路: 今の `layCenterTrack`。
6. `touchNetworkTiles` に、範囲と撤去で空いたマスを渡す。

`addTrack` も同じ形にする: 増やす番線のマス(`sidingTiles` と梯子のマス)で計画を作り、費用は `trackCost` + 撤去 + 整地。命令 `centerTracks` も計画→確認→実行の順にする。

地下(`under`)は今のまま(撤去も整地もしない)。左右だけが変わる。

### 5.3 費用
- `PRICES` に `centerDemolish: 10_000`(仮)を足す。整地は `PRICES.terraform` を使う。
- 支払いの種類は今と同じ `build`。束 A の R-56(お金の動きの明細)ができたら、内訳を「建設」「整地」「撤去」の3行で書けるよう、`co.spend` を3回に分けて呼ぶ(合計は同じ)。
- 返事の文: 「車両センターを建てました(合計 {total}。建設 {build}・整地 {terraform}・建物の撤去 {demolish})」。整地と撤去が0円のときは今と同じ文にする。
- 会社の評価で建物を半額に数える所(`economy.ts` 615行)は、今と同じく建設費だけを数える(整地と撤去は資産にしない)。

### 5.4 街への影響(束 H との約束)
- 人口は `removeBuilding` が引くので、ふつうの撤去の道具と同じになる。
- 企画書20は、この人口の減り方を「会社が建てたもので減った人口」として扱うとしている。TOWN_GROWTH_DESIGN の衰退は「運ばれていない日数」で決まり、人口の減り方では決まらないので、束 F では何も足さない。束 H で「人口が減り始めた」のニュースを人口の差から出すときは、撤去で減った分を数えないこと(束 H の設計で扱う)。そのため `removeBuilding` を呼ぶ所に、街ごとの撤去で減った人口を足す小さな口(`onDemolish?(town, pop)`)を用意し、束 H がつなぐ。束 F の時点では何もしない。

## 6. 画面(`centerPicker.ts`・`index.html`・`main.ts`)
- 「左右を反対に」のボタン(4)。
- 費用の内訳: 地上で建物か坂があるときだけ、「建設費」の下に「整地」「建物の撤去」「合計」の行を出す。地下では出さない。
- 地図の範囲の色(建てる前): 建てられない所は今の赤。撤去する建物のマスと整地するマスを、建てられる範囲の色とは別の色で塗る(色は束 D・C と合わせる。案: 撤去=橙、整地=黄)。
  - `plan()` は `{ tiles, ok, demolish, level }` を返し、`main.ts` の範囲の描画がそれを使う。
  - 計画は、指を置いた場所が変わったときだけ作り直す(毎フレームは作らない)。
- つくりかた: 地上の車両センターの道具を選んだときも、地下鉄と同じ畳める説明を出す(建てる → 出入口を本線につなぐ → 車両を買って路線に出す)。
- 文言: 用語集の「Demolish = 撤去」に合わせ、企画書の「取り壊し」は画面では「建物の撤去」と書く。新しい文はすべて JAPANESE_RULES.md の手順で決め、`docs/japanese-review/` に記録する。9言語の文を足す。
- `main.ts`・`index.html`・`style.css` は束 D が持つ。束 F は呼び出しの数行とボタン1つ・内訳の行だけを足し、PR に書く。15のボタン配置で `#centerOpts` の置き場所が変わっても、中身はこのままでよい。

## 7. 性能
- 計画を作るのは、命令を受けたときと、画面で場所を選んだときだけ。毎 tick の処理は増えない。
- 範囲は最大でおよそ 30×20 マス(番線20本・20両)。1回の計画は600マスほどを見るだけ。

## 8. テスト(PT・IT 用)
`server/vehicleCenter.test.ts` に足す:
1. 家と坂のある所に地上の車両センターを建てられる。建物が消え、街の人口が建物の分だけ減り、範囲の高さが出入口の高さにそろう。
2. 費用の内訳: 建物 n 軒・整地 s 段のとき、会社のお金が 建設費 + n×1万円 + s×800円 だけ減る。2×2 の建物は1軒と数える。
3. 範囲に道路・線路・他社の施設・自社の施設・公共の施設・産業・水があると断られ、地図(建物・高さ・人口)が変わらない。
4. お金が足りないと断られ、地図が変わらない。
5. 左に広げた車両センター(4つの向きすべて)で、番線を増やすと左側に足され、電車を入れて出せる。
6. 古いセーブ(`left` のない車両センター)を読むと右側のまま、番線の追加と出し入れが今と同じに動く。
7. 番線を増やすときも、建物と坂を片付けて増やせる。費用に内訳が足される。
8. 地下の車両センターは、左右を選べ、撤去と整地は行わない。
画面(IT・ST): 道具の画面で左右を変えると範囲の表示が鏡写しになる。撤去と整地のマスが色で分かる。内訳の合計が実際に払った額と同じ。スマホでも押せる。

## 9. PR の分け方
1. `feature/v3-center-side`: R-43(左右)。`vehicleCenter.ts`・`centerOps.ts`・`transitLayer.ts`・`transit.ts`・`centerPicker.ts`・`index.html`(ボタン1つ)・i18n・テスト5・6・8。
2. `feature/v3-center-clear`: R-42(撤去と整地)。1のあと。`vehicleCenter.ts`・`centerOps.ts`・`fleet.ts`・`economy.ts`(`PRICES` に1行)・`centerPicker.ts`・`main.ts`(範囲の色の数行)・`index.html`(内訳の行・つくりかた)・i18n・テスト1〜4・7。

どちらも CHANGELOG の未リリースに1行足す。触るファイルが重なるのは、束 D(`main.ts`・`index.html`)と、束 E の R-35 と束 G の R-06(`fleet.ts`)。`fleet.ts` は `buildCenter`・`centerTracks` の2つの関数だけを触る。

## 10. 決めたこと(仮)と、気をつけること
- 自社の施設・売りに出ている施設も断る(5.1)。ユーザーの企画書にない決まりなので、PR に書いて確かめる。
- 撤去で範囲の外にはみ出す大きな建物も、まるごと消す(今の撤去の道具と同じ)。範囲の色ではみ出す分も見せる。
- 整地で範囲の外の隣のマスとの高さの差が2段以上になることがある。今の整地の道具と同じ扱いで、断らない。
- 撤去の1万円は仮。遊んだ感触で `PRICES.centerDemolish` を調整する。
