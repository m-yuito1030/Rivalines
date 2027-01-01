# v3 の設計: 束 C 絵

2027-01-01 作成。PS(プログラム設計)の成果物。対象は [V3_REQUIREMENTS.md](../../V3_REQUIREMENTS.md) の束 C(R-28 の試作、R-63、R-64、R-08、R-65、R-25、R-26、R-29、R-27、R-28 の本番、R-30)と、束 G の貨物列車の絵(R-06 の絵)。企画書は [V3_PLAN.md](../../V3_PLAN.md) の4・14・16・23・24。束をまたぐ約束は [00-interfaces.md](00-interfaces.md)(とくに4.3と10章の「C 絵」、11章のユーザーの決定)。描画の決まりは [RENDER_BUDGET.md](../../RENDER_BUDGET.md)。
数字に「仮」と書いたものは、試作で測ってから決め直す。

## 1. 今の描き方(develop-v3 で調べた結果)

| 物 | 描いている場所 | 描き方 |
|---|---|---|
| 地面・崖・海 | `terrainDraw.ts` の `drawTerrainTile`、`groundDetail.ts` | チャンク(16×16 マス)の canvas に、ひし形と壁を 2D の線と塗りで描く。草と舗装の細かい模様は `groundDetail.ts` の世界の座標に合わせた小さな canvas(`grassPiece`・`asphaltPiece`)を貼る。水面は色だけで、動きはない |
| 道路 | `drawTile.ts` の `drawRoad`・`roadBase`(70〜182行) | 縁石・歩道・車道・印を層ごとに、中心の四角と4方向の腕に分けて重ねる。一方通行の矢印、中央線、横断歩道、街灯(`roadLamp`)もここ |
| 線路 | `drawRail` | 8方向のビット。斜めの腕は別の形 |
| 坂 | `drawRamp` | 低い側から上る向きだけ。4方向×道路と線路 |
| 橋・高架 | `drawBridgeTile`、`viaductFront.ts`、`transitLayer.ts` の `drawDecks` | 手前に来る高架だけを別の層に描き直す |
| トンネルの入口 | `drawTunnelPortal` | 東と南の2面。地下鉄の入口(地上の線路が地下に入る所)でも使う |
| バス停・地下鉄の入口・信号・待っている人 | `transitLayer.ts`(`drawBusStop`・`drawEntrance`・`drawSignal`・`drawStationPart`) | pixi の Graphics に箱を組み合わせて描く。静止物の描き直しは約1秒ごと(598行)と、範囲を出たとき・版が変わったとき。バス停の屋根は決まった青(0x2f7dd1) |
| 車庫 | `transitLayer.ts` の小屋(1208〜1260行)、箱の車庫(776〜797行)、`drawCenter`(1168〜1194行)、`depotShed.ts` | 小屋は8方向、長さ・幅の3種、中と壁、種類ごとの屋根の色と、選んだときのオレンジ。小屋が置けないときは箱の車庫。車両センターは事務所と車止め |
| 古い駅(0〜99) | `transitLayer.ts` の箱の駅 | 箱で描く。100〜179 は `stationSprites.ts` が `station{0-3}_{0-1}.webp` から描く |
| 施設4種 | `buildingSprites.ts` の `SHEET_URLS` | v2 で足した PNG(parking・supermarket・resort・onsen)。デザインの表は `facilitySprites.json`(各10デザイン×S・M・L) |
| リニア | `maglev.png`(`tools/vehicle-sprites/maglev.py`)、表は `maglevDesigns.json` | Pillow の絵 |
| 空港 | `airportSprites.ts`(`airport.webp`、`tools/airport-sprites`) | Pillow のドット絵。読めないときは `drawAirTile` の箱 |
| 産業 | `app/industryLabels.ts` | 敷地の枠と名前だけ。絵はない |
| 夜 | `main.ts` の100行目 `tintLayer` | 画面全体に乗算の色を1枚重ねる(`dayTint.ts` の `tintOf`)。建物の窓の夜の明かりは今はない |

チャンクの解像度(`chunkRenderer.ts` の `pickResolution`): パソコンは 0.5・1・2倍、スマホは 2・1.5・1倍のうちメモリの予算(`PHONE_VIEW_BUDGET`)に収まる最も細かいもの、だめなら 1 か 0.5倍。遠くの段(LOD が 0 より大きいとき、283行と440行)は、マスの代わりに `lodCellColor` の色で塗る。

3D モデルから描いている物の作り方(`tools/building-3d` ほか)は共通で、three.js のページを headless の Chromium で開き、2:1 の等角(方位45度・仰角30度)、左上の光、ゲームの1画素に2画素で描いて、1枚のアトラスと `[x, y, w, h, anchorX, anchorY]` の表(`src/shared/data/*Designs.json`)を書き出す。アトラスは損失ありの WebP(quality 80、alpha_quality 100)。今のアトラスの合計は約 25.8MB。

## 2. 共通の作り方

### 2.1 道具

| 物 | 道具 | アトラス | 表 |
|---|---|---|---|
| 道路・線路・坂・高架・橋・トンネルの入口・地面 | 新規 `tools/ground-3d/`(`run.cjs` は building-3d のものを使う) | `ground.webp`、`track.webp` | `groundKit.json`、`trackKit.json` |
| プロフィールの絵 | 新規 `tools/profile-3d/` | `src/client/assets/profile-icons.webp`(束 D とそろえる) | `profileIcons.json` |
| 本社・大型建設事業・工事中の囲い・ターミナル駅の飾り | `tools/building-3d/landmark.html`(新規) | `landmarks.webp` | `landmarkDesigns.json` |
| 産業と出資の段階の設備 | 新規 `tools/industry-3d/` | `industries.webp` | `industryDesigns.json` |
| 施設4種 | `tools/building-3d/facility3.html`(新規) | `facilities3.webp` | 今の `facilitySprites.json` の番号をそのまま使う(3.6) |
| リニア | `tools/train-3d`(`params.json` に車種を足す) | `maglev.webp` | 今の `maglevDesigns.json` をそのまま使う(番号と表の場所は変えない) |
| 貨物列車(束 G の R-06) | `tools/train-3d`(`params.json` に2車種を足す) | `train.webp` に足す | `trainDesigns.json` |
| 空港 | 新規 `tools/airport-3d/` | `airport.webp` を置き換え | `airportKit.json` を置き換え |
| バス停・車庫・地下鉄の入口・信号・遮断機と警報灯・待っている人 | 新規 `tools/transit-3d/` | `transit.webp` | `transitKit.json` |

- 表の形は今と同じ `[x, y, w, h, anchorX, anchorY]`(ゲームの画素の2倍)。アンカーは敷地の中心。読み込む側は今の `buildingSprites.ts` の `loadImage` と同じく、失敗したら `null` を返して代わりの描き方に切り替える。
- 描くのに時間のかかる物(駅は1枚20分)は、`QUERY='?lim=…'` で一部だけ描ける形にする。止めるときは PID で止める(`pkill` は使わない)。

### 2.2 読み込みの決まり
- 起動に要るアトラス(地面・道路・線路)は、今のアトラスと同じく最初に読む。プロフィールの絵・本社・産業・空港などは、最初に要る画面か地図の範囲に入ったときに読む(遅延読み込み)。
- 大きなアトラスは、読み込んだときに `img.decode()` で展開を済ませてから使う。最初に描くコマで展開が起きて長いコマになるのを防ぐ。
- 読み込む量の上限(仮): v3 で「増える量」を 8MB 以内にする。古い PNG と Pillow の絵を消して減る分は数えない(差し引きではない)。PR には、増えた量と減った量と、差し引きの合計の3つを書く。
- 展開したあとのメモリ: アトラスは展開すると「幅×高さ×4バイト」になる。チャンクのテクスチャの予算(`PHONE_VIEW_BUDGET`、190MB)とは別に数え、PR に書く。

### 2.3 夜の色付け(R-25 の前半。束 C の最初の PR に前倒し・ユーザー決定)
企画書14では、夜の暗さを「画面に色を重ねる」から「地図と乗り物の絵に色を付ける」に変える。枝 `feature/vehicle-night-lights`(a9fd52d)が途中まで作ってある。

- 最初の PR では、この枝の `Daylight`(色の付け方)だけを develop-v3 に載せ替える。ライトの部分(`lampLevel`、`vehicleLamps.ts` と、それを呼ぶ `transitLayer.ts` の行)は切り離し、ライトそのものは企画書11の7(R-25 の後半)で入れる。
- pixi v8 では、親の Container に付けた `tint` は子にも掛かり、子の1つだけを外すことはできない。乗り物の層(`transitLayer` の `veh`)には、夜に色を付けないライトの Sprite が入る(R-25 の後半)ので、乗り物を含む Container にまとめて色を付けることはしない。枝 a9fd52d の `Daylight` と同じく、次のように分ける。
  - 地図の土台: `worldRoot` の下に新しい子の Container `dayGround` を作り、`underground.backdrop`・`chunks.container`・`underground.tracks` をこの順に入れる。今の `worldRoot.addChildAt(underground.backdrop, 0)` と `worldRoot.addChildAt(underground.tracks, 2)`(`main.ts` 268・269行)は、`dayGround.addChildAt(…, 0)` と `dayGround.addChildAt(…, 2)` に替える(番号の意味は今と同じで、チャンクの下に背景、上に地下鉄の線路)。`dayGround` は `worldRoot` の 0 番に置き、そのあとに `transitLayer.g`・`constructionFx.g`・`tools.overlay` が今の順で続く。`dayGround` には Container ごとに色を付ける。
  - `transitLayer.g`: `transitLayer.setDaylight(tint, lamps)` で、`g` の子のうち `veh` 以外に色を付ける(枝と同じ)。`veh` の中の乗り物の Sprite は、出すときに1つずつ `tint` に同じ色を入れる。ライトの Sprite には色を付けない。
  - `constructionFx.g`: `Daylight` の部品の一覧に入れて、直接色を付ける。
  - `tools.overlay`(建てるときの予定地の表示)は暗くしない(PM の判断)。枝 a9fd52d は暗くしていたので、ここを変える。予定地は夜でも見やすいほうがよいため。
  - ラベル・HUD は今と同じく `worldRoot` の外で、色を付けない。
  - あとから足す層の決まり: 地図の土台の層は `dayGround` に入れる。`transitLayer.g` の子に足す層は `setDaylight` で自動で色が付く。それ以外の場所に足す層は、`Daylight` の部品の一覧に登録する。付け忘れはテストで見つける(5章)。
- 地下鉄の画面では白(色を付けない)。今の `main.ts` の `underground.active ? 0xffffff` と同じ。
- 観戦ページ(`watch/main.ts`)も同じ付け方にする。
- 確かめ方: 0時・6時・12時・18時に時刻を固定して、スクリーンショットを取る Playwright のスクリプトを `tools/perf-watch/` に足す。新しいアトラスの PR はこれを貼る。

### 2.4 描く層の分け方(00-interfaces.md の4.3)

| 物 | 描く層 | 変わったとき |
|---|---|---|
| 地面・道路・線路・坂・橋・トンネルの入口 | チャンク | 今と同じく `markDirty` |
| 本社・大型建設事業・工事中の囲い・ターミナル駅の飾り | チャンク | `map.structures` の版 `structureVer` が変わったら、その敷地のチャンクを `markDirty` |
| 産業と、出資の段階の設備・出資の工事中 | チャンク | 段階や工事の印が変わったら、その敷地のチャンクを `markDirty` |
| 再開発の工事中の囲い | チャンク | 束 H の `District.state` が変わったら、地区の外周のチャンクを `markDirty` |
| 本社の看板の会社の色 | チャンクに焼き込む | 会社の色が変わったら、その会社の本社のチャンクを `markDirty` |
| バス停・地下鉄の入口・車庫・信号の本体 | `transitLayer` の静止物(約1秒ごと) | 今と同じ |
| 遮断機・警報灯・信号の灯り・待っている人 | 乗り物と同じ毎コマの Sprite の層 | 毎コマ。Sprite は `transitLayer.ts` の `nextSprite`(860行)と同じ形の使い回しで出す |

- どれも変わるのは日の単位なので、チャンクに描いて変わったときだけ描き直すほうが、別の層に毎回描くより軽い。
- チャンクの外にはみ出して描く物(背の高い本社・展望タワー・産業の煙突など)は、`frontOverlay.ts` の前後の計算に入れ、車両や建物との重なりを今の建物と同じにする。
- 工事中の印は 00-interfaces.md の4.2 の表(`Structure.state`・`District.state`・束 G の工事の印)を読む。今の `map.construction` は使わない。

### 2.5 チャンクの描画の引数(束 M との約束)
`ChunkRenderer` の作るときの引数 `opts`(今は `{ lowMem, renderer }`)に、次の2つを足す。足すのは束 C の PR 2(PM 決定)。束 M(配信の負荷)は、PR 2 で入った引数を観戦ページから渡すだけにする。

- `maxCacheMB?: number`: チャンクのテクスチャに使うメモリの上限(MB)。渡したときは、`lowMem` から決まる値より優先する。
- `resolution?: number`: 渡すと `pickResolution` を使わず、チャンクの解像度をこの倍率に固定する。遠くの段(LOD が 0 より大きいとき)は今のまま `lodCellColor` で塗る。

どちらも渡さないときは今と同じ動き。試作の測定では、`resolution` で解像度を固定して前後を比べる(3.1 の「解像度を決めてから測る」)。

## 3. 物ごとの設計

### 3.1 道路・線路・地面の試作(R-28 の試作。11の1)
いちばん重い物なので最初に作り、負荷を測ってから本番に進む。予算を守れなかったときは、公開を待って描き方を相談する(要件確認の Q-05 で決定)。夜の色付け(2.3)の PR を待たずに並行して進める。

道路の部品(今の `roadBase` の層の順に合わせる)
- 腕と中心をそのまま重ねると、縁石が歩道の上に、歩道が車道の上に重なってしまう。今の `roadBase` と同じく、部品を「下地(影・縁石)」「舗装(歩道・車道)」「印」の3つの層に分け、マスごとに層の順に描く(下地の中心と腕 → 舗装の中心と腕 → 印)。
- 部品: 各層に中心の四角1枚+4方向の腕4枚。
- 印: 一方通行の矢印(4方向)、中央線(腕が2本以下で両方向のとき)、横断歩道(腕が3本以上のとき)、停止線。今の `drawRoad` の条件をそのまま使う。
- 舗装の質感: 今の `asphaltPiece` は世界の座標に合わせた模様で、隣のマスと継ぎ目なくつながる。3D の舗装の絵に置き換えると継ぎ目が見えるおそれがあるので、試作では「3D の舗装に `asphaltPiece` を重ねる」と「3D の舗装だけ」を見比べて決める。
- 街灯は今の `roadLamp` の位置に小さな絵を置く。

線路の部品
- 中心のバラスト1枚+8方向の腕8枚(斜めは別の絵)。分岐は腕の重ね合わせ。バラストと枕木・レールの2層に分け、層の順に描く。
- 踏切は道路と線路が重なるマスに、踏切板と警報機の柱をチャンクに描く。遮断機の棒と警報灯の光は毎コマの Sprite の層(2.4)。

坂・橋・トンネルの入口
- 坂は今と同じく、低い側から上る向きだけ。4方向×道路と線路の8枚。
- 高架と橋: 橋脚・桁・欄干を別の絵にして、高さ(`lift`)に合わせて橋脚を縦に繰り返す。手前の重なりは今の `viaductFront.ts` と `drawDecks` の仕組みのまま、描く物だけを絵に替える。
- トンネルの入口: 今と同じく東と南の2面×道路と線路。地下鉄の入口(地上の線路が地下に入る所)でも使う。

地面
- 今の地形は段(レベル)で、斜めの面はない。企画書16の「高さと斜面の向きごとの部品」は、坂(上)と崖の壁として描く。斜めの地面を新しく作ることはしない。
- 上の面は今の `landColor` の色を残し、3D で描いた質感の絵(草・土・岩・砂・雪の5種×4つの揺らぎ)を乗算で重ねる。草の質感を繰り返しの模様にすると、広い草地で同じ模様の並びや継ぎ目が見えるおそれがある。今の `grassPiece` と同じく世界の座標で模様をずらし、試作で継ぎ目が見えないか確かめる。
- 崖の壁は東と南の2面×段数(1〜4、5段以上は繰り返し)×質感。
- 水面は今と同じく色だけ(動きは足さない)。岸の砂浜だけ絵にする。

解像度
- アトラスは2倍で作る。チャンクの解像度が 2・1.5・1・0.5倍のどれでも、同じアトラスを縮めて描く(スマホの 1.5倍を含む)。
- 遠くの段(LOD が 0 より大きいとき)は、今と同じく `lodCellColor` の塗りを使い、絵は使わない。
- 試作の測定の前に、試作の段階で使う解像度の決まりを固めてから測る(途中で変えると数字を比べられない)。解像度は 2.5 の `resolution` で固定して測る。

試作の範囲と、本番に進む条件
- 試作は、道路(直線・曲がり・T字・十字・坂・一方通行)、線路(直線・斜め・分岐・坂)、平地と崖2段・砂浜・雪だけを描き、開発用の切り替え(URL の `?ground3d=1`)で今の描き方と切り替えられるようにする。
- 測る数字を数える `PerfStat` を試作の PR で足す: チャンク1枚を描く合計時間(何コマかに分かれても合計する)と、画面が埋まるまでの時間(開いた直後と、遠くへ移動した直後)。開発用の表示(時計を5回タップ)に出す。
- ほかに測る数字: RENDER_BUDGET の「長いコマの数(33ms超・100ms超、直近10秒)」と最長のコマ、アトラスの読み込む量と展開したメモリ(2.2)。
- 測る場所: 公開中のワールドの控えで、都市の中心・海沿い・山の3か所。試作の段階はパソコン(Chrome)と、Playwright のスマホの大きさ(低いメモリの扱い)で測る。iPhone の実機での測定は ST でユーザーが行う(ユーザー決定。試作の段階では頼まない)。
- 条件: 長いコマの数が今より増えない。チャンク1枚を描く時間が今の1.5倍以内(仮)。画面が埋まるまでの時間が今より長くならない。満たさないときは数字を PM に出し、ユーザーに相談する。

### 3.2 プロフィールの絵(R-63。11の2)
- 40種類(仮)。題材は企画書23のとおり、ゲームに出てくる物にする: バス・電車・リニア・飛行機・駅・街並み(建物)など。種類ごとの数は描く前に一覧を作って PM に見せる。
- 形は束 D とそろえる: 1枚のアトラス `src/client/assets/profile-icons.webp`、1枚はゲームの画素で 64×64(アトラスは2倍の 128×128 のセル)。背景は透明で描き、画面の側で会社の色の丸の上に重ねる。絵が読めないときは今の色の丸(束 D)。
- 読み込みは、ほかのアトラスと同じく `import` してハッシュ付きの URL で読む(`/assets/` は1年の immutable で配るため、`public/` には置かない。PM 決定)。入口は `render/profileIcons.ts` の `loadProfileIcons()`。
- 絵はセルの約88%(112/128)に収まるように描く。電車・飛行機など横に長い絵は、丸で切り抜くと左右の端が少し欠ける。切り抜かずに丸の上に重ねるか、欠けてよい前提で使う(束 D)。
- 番号 0〜39 は固定する(セーブとアカウントに番号だけを持つ)。足すときは末尾に足し、並べ替えない。
- AI 会社の絵は、束 D の表 `AI_ICON`(`src/shared/sim/ai/`、専門と性格で決める)が番号を指す。束 C は絵だけを用意する。

### 3.3 本社(R-64。11の2)
- 本社は `map.structures` の `kind: 'hq'`(00-interfaces.md の4.1)。描く側は `structures` を読み、チャンクに描く(2.4)。
- 段階4つ(事務所・中層・高層・超高層)×3種類=12デザイン。敷地はどれも2×2(試作Aで決定)。
- `landmark.html` で描き、建物の絵と同じ表の形にする。
- 看板・旗など会社の色を出す所は、白い部品として別の絵にする。チャンクに描くとき、この部品に会社の色を付けてから重ねる(焼き込み)。会社の色が変わったら、その会社の本社のチャンクを `markDirty` する。
- 名札は束 D の側。

### 3.4 産業(R-08。11の3)
- 種類と数: 鉄鉱山20・製鋼所20(枝 `feature/industry-sprites` の案、[INDUSTRY_DESIGNS.md](../../INDUSTRY_DESIGNS.md))、工場10、農場・漁港・食品工場・森林・製材所を10ずつ(要件確認の Q-04 で決定)。合計100デザイン。
- 敷地: 鉄鉱山2×2・製鋼所4×4・工場3×3(今の `IND_SIZE`)。農場・食品工場・森林・製材所は3×3、漁港は2×2(束 G の設計で決定)。
- 出資の段階(R-49): 同じ絵に設備を足して表す(Q-04 で決定)。デザインごとに、段階1〜3で足す設備(タンク・建屋・クレーンなど)を別の絵として描き、元の絵の上に重ねる。100デザイン×段階3の重ね絵。出資の工事中は、束 G の工事の印を読み、敷地の端に小さな囲いと資材の山の部品を重ねる。
- どの絵を使うかは、今の決まりどおり産業の番号と世界の種で決める(セーブに足さない)。
- 描く層: チャンクに描き、段階や工事の印が変わったら `markDirty`(2.4)。煙突など背の高い物は `frontOverlay` に入れる。今の `IndustryLabels` の枠は消し、名前と稼働率のラベルだけを残す。
- 地面は砂利・土・舗装の敷地にして、街の建物と区別する(INDUSTRY_DESIGNS.md のとおり)。

### 3.5 大型建設事業・工事中の囲い・ターミナル駅の飾り(R-65。11の6より前)
- 大型建設事業は `map.structures` の `kind: 'landmark'`。種類と敷地は、展望タワー2×2、大きな競技場4×4(束 J の設計で決定)。描く側は `structures` を読み、チャンクに描く(2.4)。完成した物と工事中(`Structure.state = 'building'`)の両方を描く。
- 大きなターミナル駅は、自社の駅の上に重ねる飾りの部品として描く(00-interfaces.md の4.1・4.3)。大きさは元の駅(`Structure.stationId`)から取り、駅の長さと番線の数に合わせて屋根・駅ビルの部品を並べる。駅そのものの当たり判定とホームは変えない。
- 工事中の囲い: 仮囲いの板・クレーン・足場を部品で描き、敷地の外周に並べる。
  - 大型建設事業の工事中: その敷地の外周。
  - 再開発の工事中: 束 H の地区の範囲(10〜14マス四方)の外周。`District.state = 'building'` のあいだ。
  - 今の `drawConstruction`(1マスの工事中)とは別物で、`map.construction` は使わない。

### 3.6 施設4種・リニア・貨物列車・空港・バス停・車庫・地下鉄の入口・信号(R-26。11の7)
- 施設4種: 駐車場・スーパー・リゾートホテル・スーパー温泉を、今の `facilitySprites.json` の各10デザイン×S・M・L を同じデザイン番号のまま `facility3.html` で描き、`facilities3.webp` にまとめる。`facilitySprites.json` は `facilityPicker.ts`(52行)と `infoPanel.ts`(238行)が使うので消さない。消すのは `SHEET_URLS` と4つの PNG だけ(R-30)。大きさと当たり判定は今の `facilityGeom` のまま。
- リニア: `train-3d` に車種を足して描き、`maglev.webp` に書き出す。表は今の `maglevDesigns.json` のまま(番号も場所も変えない)。槍のような先頭と光る線(#239・#240)は残す。
- 貨物列車(束 G の R-06): 束 G が足す2車種を `train-3d` に足して描き、`train.webp` と `trainDesigns.json` に加える。束 G は、この絵ができるまで今の電車の絵の番号を仮に使う。
- 空港: 建物(ターミナル・管制塔・格納庫・搭乗橋)は 3D で描く。滑走路・誘導路・駐機場・柵は、道路と同じく部品(隣とのつながり `AirSides`)で描く。`drawAirTile` の箱は読み込みに失敗したときだけ使う。
- バス停: 選べる形ごと(角の小さなバス停を含む)に描く。屋根は会社の色にする(ユーザー決定。今は決まった青 0x2f7dd1)。屋根を白い別の絵にし、`tint` に会社の色を入れる。Graphics をやめて Sprite に替える。
- 車庫(今の描き方をすべて置き換える):
  - 小屋: 8方向、長さ・幅の3種、中の床と壁、屋根。屋根は白い別の絵にして、今と同じく種類ごとの色と、選んだときのオレンジを `tint` で付ける。`depotShed.ts` の場所の計算は変えない。車両が下をくぐる見え方は、屋根を手前に置く今の順番を保つ。
  - 小屋が置けないときの箱の車庫(776〜797行)も、絵の車庫にする。
  - 車両センターの事務所と車止め(`drawCenter`)も絵にする。束 F が車両センターの建て方を変えるので、束 F の PR のあとに出す。
- 地下鉄の入口: 4方向を描く(`entranceTile` の向き)。
- 信号: 本体(柱と灯具)を8方向で描く(静止物の層)。赤と青の灯りは小さな別の絵にして、毎コマの Sprite の層で出す。信号の変化で本体を描き直さない。
- 遮断機・警報灯: 束 I の R-36 で使う。遮断機の棒(上がった形・下りた形・途中の角度3つ)と、警報灯の点いた形・消えた形を描き、毎コマの Sprite の層で出す。

### 3.7 待っている人(R-29。11の7)
- 人の絵を12種類(服の色と形)×向き2で描く。ゲームの画素で 4×8 程度。
- 毎コマの Sprite の層に置き、`nextSprite` と同じ形で使い回す。
- 人数に合わせて増減する動き(`transitLayer.ts` の `shownDt` と黄金比で並べる処理)は変えず、箱の代わりに絵を置く。1つの駅に出す人数の上限(今の `cap`)は変えない。

### 3.8 古い駅の置き換え(R-27。11の7)
- 古いセーブを読むとき、`transitStore.restore`(`src/shared/sim/network/transitStore.ts` 55行)の側で、デザイン0〜99の駅を、近い 3D の駅(100〜179)に置き換える。置き換え表 `src/shared/data/oldStationMap.json` を作る(屋根の形と色が近い物)。
- 変えるのはデザイン番号だけ。番線・ホームの長さ・向き・大きさ・設定は変えない。
- 済んだ印は `v3Stations` としてセーブに持ち、2回目からは置き換えない。
- 置き換えた会社には、束 B の `CompanyNotice`(`kind: 'v3-upgrade'`)に駅の置き換えの項目を足して知らせる(要件確認の Q-08 で決定)。
- 新しく建てる駅も 100 以上に限る。今は0を許しているので直す:
  - `server/ai.ts` 490行の AI 会社の駅 `design: 0` を、100 以上の番号にする。
  - `src/shared/world/stations.ts` の `planStation`(139行)と `planSubStation`(203行)の下限、`validStationOptions`(187行)の範囲を `STATION_KIT_BASE` 以上にする。
- 置き換えたあと、`transitLayer.ts` の箱で駅を描く処理を消す(読み込みに失敗したときの代わりは、箱1つの簡単な形だけ残す)。

### 3.9 道路・線路・地面の本番(R-28 の本番。11の7)
- 3.1 の試作で決めた形で、残りの部品(全方向の坂、崖の段、海と川の岸、雪、高架と橋、トンネルの入口)を描き足し、開発用の切り替えを外して新しい描き方だけにする。
- 古い描き方(2D の線と塗り)は、アトラスの読み込みに失敗したときだけ使う。

### 3.10 片付け(R-30。最後)
- 使わなくなった PNG(`maglev.png`、`parking.png`、`supermarket.png`、`resort.png`、`onsen.png`)と、Pillow の生成スクリプト(`tools/vehicle-sprites/maglev.py`、`tools/airport-sprites`、`tools/facility-sprites` のうち使わない物)を消す。`facilitySprites.json` は消さない(3.6)。
- 残す代わりの描き方は「読み込みに失敗したとき」だけに使う。そのことをテストで確かめる(5章)。
- 読み込む量の前後(増えた量・減った量・差し引き)を PR に書く。

## 4. セーブと通信
- 束 C がセーブを変えるのは R-27(駅のデザイン番号の置き換えと、済んだ印 `v3Stations`)だけ。
- `map.structures`(本社・大型建設事業)のセーブと通信は 00-interfaces.md の4.1(束 D・J)。束 C は `structures` を読んで描くだけ。
- プロフィールの絵の番号のセーブと通信は束 D。
- 通信の形は束 C では変えない。

## 5. テストの計画(PT・IT で使う)

単体テスト(PT)
- 表の検査: 各 `*Designs.json`・`*Kit.json` について、すべてのデザインと大きさに枠があり、枠がアトラスの外に出ないこと(`buildingSprites.test.ts` と同じ形)。産業は100デザイン×段階0〜3、本社は12、プロフィールの絵は40。
- 道路と線路の部品: 4方向と8方向のすべてのビットの組み合わせで、選ぶ部品と描く層の順(下地 → 舗装 → 印)が決まること。中央線・横断歩道・一方通行の矢印の条件が今の `drawRoad` と同じこと。
- 読み込みに失敗したとき: アトラスを `null` にして描くと、代わりの描き方が呼ばれること。読めたときは呼ばれないこと。
- 古い駅の置き換え: 0〜99 の駅を持つセーブを `transitStore.restore` で読むと、すべて100〜179 になり、番線・ホームの長さ・向きが変わらないこと。2回読んでも1回分しか変わらないこと(`v3Stations`)。`CompanyNotice` に項目が1つ足されること。
- 新しい駅の番号: `planStation`・`planSubStation`・`validStationOptions` が 0〜99 を断るか 100 以上に直すこと。AI 会社が建てる駅が100以上であること。
- 産業の絵の選び方: 同じ産業の番号と種なら、再起動しても同じ絵になること。
- 夜の色付けの層: 構造のテストで次を確かめる。`dayGround` の中に背景・チャンク・地下鉄の線路がこの順にある。`setDaylight` のあと、`transitLayer.g` の子のうち `veh` 以外にすべて色が付き、`veh` 自体には付かない。乗り物の層は Sprite ごとに色が付き、ライトの Sprite には付かない。`constructionFx.g` に色が付く。`tools.overlay`・ラベル・HUD には色が付かない。
- `markDirty`: `structureVer` が変わったとき・会社の色が変わったとき・産業の段階が変わったときに、その敷地のチャンクだけが `markDirty` されること。

結合テスト(IT)
- 公開中のワールドの控えを v3 で開き、駅・施設・バス停・空港・車庫が消えたり場所が変わったりしていないこと(当たり判定 `pickTile` で同じマスが選べること)。
- 夜の色付け: 2.3 のスクリプトで0時・6時・12時・18時のスクリーンショットを取り、新しい絵がすべて夜に暗くなること。観戦ページも同じ。
- 地下鉄の画面と透かす表示で、道路・線路・地面の重なりが今と同じであること。
- 背の高い物(本社・展望タワー・産業の煙突)と車両の前後の重なりが正しいこと(`frontOverlay`)。
- 負荷: 3.1 の測り方で、新しい絵を入れるたびに長いコマの数が増えていないこと(PR ごとに前後の数字)。

## 6. PR の分け方と順番

| 順 | PR | 主に触るファイル | 依存 |
|---|---|---|---|
| 1 | 夜の色付けの方法を変える(R-25 の前半。枝 `feature/vehicle-night-lights` の `Daylight` だけを載せ替え、ライトは切り離す) | `dayTint.ts`、`main.ts`(束 D。`tintLayer` の数行)、`watch/main.ts`(束 M)、`transitLayer.ts` | なし |
| 2 | 道路・線路・地面の試作(R-28 の試作。PR 1 と並行) | 新規 `tools/ground-3d/`、`drawTile.ts`・`terrainDraw.ts`・`chunkRenderer.ts`(2.5 の引数 `maxCacheMB`・`resolution` を足す)・`perfStat.ts`、`main.ts`(束 D。開発用の表示の数行)、`watch/main.ts`(束 M) | なし(PR 1 と並行) |
| 3 | プロフィールの絵(R-63) | 新規 `tools/profile-3d/`、`src/client/assets/profile-icons.webp` | なし |
| 4 | 本社の絵(R-64) | `tools/building-3d/landmark.html`、新規 `render/structureSprites.ts`、`chunkRenderer.ts` | 1、束 D の D6(`structures.ts`) |
| 5 | 産業の絵と出資の設備(R-08) | 新規 `tools/industry-3d/`、新規 `render/industrySprites.ts`、`chunkRenderer.ts`、`transitLayer.ts`、`frontOverlay.ts`、`app/industryLabels.ts` | 1、束 G の R-04・R-05 |
| 6 | 大型建設事業・囲い・ターミナル駅の飾りの絵(R-65) | `tools/building-3d/landmark.html`、`render/structureSprites.ts`、`chunkRenderer.ts`、`frontOverlay.ts` | 4、束 H の地区。束 J の J7(R-48)は仮の絵で先に出るので、この PR で J7 の絵を差し替える(PM 決定) |
| 7 | 施設4種・リニア・貨物列車・空港(R-26 の前半、R-06 の絵) | `tools/building-3d/facility3.html`、`tools/train-3d`、新規 `tools/airport-3d/`、`buildingSprites.ts`、`airportSprites.ts`、`vehicleSprites.ts` | 1、束 G の G-4(車種) |
| 8 | バス停・車庫・地下鉄の入口・信号・遮断機と警報灯・待っている人(R-26 の後半、R-29) | 新規 `tools/transit-3d/`、`transitLayer.ts`、`depotShed.ts` | 1、束 F(車両センター)、束 I の R-36 |
| 9 | 古い駅の置き換えと新しい駅の番号(R-27) | `transitStore.ts`、`stations.ts`、`server/ai.ts`、新規 `oldStationMap.json`、`transitLayer.ts` | 8、束 B の `CompanyNotice` |
| 10 | 道路・線路・地面の本番(R-28 の本番) | 2 と同じ | 2 の数字の承認 |
| 11 | 乗り物の夜のライト(R-25 の後半) | `vehicleLamps.ts`、`transitLayer.ts` | 1 |
| 12 | 片付け(R-30) | `tools/`、`src/client/assets/` | 3〜11 |

重なりの注意
- `transitLayer.ts`: 束 C の1・5・8・9・11、束 I(踏切の遮断機、R-36)、束 F(車両センター)が触る。束 I は8の遮断機の絵を使うので、8より先に出すときは箱の仮の絵で進め、8で絵に替える。束 F の PR のあとに8を出す。
- `main.ts` は束 D が持つ。1と2で触るのは数行だけにし、PR に書く。
- `watch/main.ts` は束 M(配信の負荷)も触る。1と2で触るのは数行だけにし、束 M と順番を合わせる。
- `chunkRenderer.ts` の引数(2.5)は束 C の PR 2 で足す。束 M はそのあとで観戦ページから渡す。
- `stations.ts`・`server/ai.ts`・`transitStore.ts` は9の数行だけ。束 A・B の PR と重なるときは先に出た方の上に載せ替える。

## 7. リスクと、決まっていないこと
- 道路・線路・地面の負荷: いちばん大きなリスク。試作(2)の数字で判断する。守れなければ公開を待って相談(決定済み)。
- 読み込む量: 産業100デザインと出資の重ね絵、プロフィールの絵40、空港、交通の部品で増える。増える量が 8MB(仮)を超えるときは、産業の絵の解像度を下げるか、遅延読み込みを細かくする。
- 舗装と草の質感の継ぎ目(3.1): 試作で見比べて決める。
- プロフィールの絵40種類の内訳(バス・電車・リニア・飛行機・駅・街並みの数): 描く前に一覧を PM に見せる。
- 束 C の作業時間: 3D の絵を描く時間が長い(駅は1枚20分)。描く PR は、`?lim=` で一部だけ描いて先に見た目を確かめ、全部を描くのは最後にする。
