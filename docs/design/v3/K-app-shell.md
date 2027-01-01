# v3 の設計: 束 K アプリの外回り(R-53・R-52・R-20)

2027-01-01 作成。PS(プログラム設計)の成果物。正本は [V3_PLAN.md](../../V3_PLAN.md) の 8・28・29 と [V3_REQUIREMENTS.md](../../V3_REQUIREMENTS.md)。画面の見た目と文言は、試作 `projects/ui-mock/v3画面/A/` の「5_アプリの案内」と「6_版の確かめ」(日本語の直しの後のもの)に合わせる。「仮」と書いた数字は、実装のあとに調整できる。

この束は、ゲームの中身に触らない。毎 tick の処理は増えない。

## 1. 作業の分け方

| PR | 要件 | 内容 | 先に要るもの |
|---|---|---|---|
| K-1 | R-53 | 版の確かめと、強制の読み込み直し | 束 A の A1 と束 B の B1。`server/index.ts` は A1 → B1 → K-1 の順に取り込む([00-interfaces.md](00-interfaces.md) の 5.3) |
| K-2 | R-52 | ホーム画面に追加する手順の案内 | 束 A の `schema.ts`(手順を1つ足すため)。束 D の `registerOtherItem`(「その他」の入口)。`accountStore.ts` は束 D の D5 も触るので、先に取り込まれた方の上に載せ替える |
| K-3 | R-20 | v1 の廃止の残り | なし。VPS の作業は v3 の公開の日に、ユーザーの許可を取って行う |

K-1 と K-2 は同じファイル(`auth.ts`)を少し触るので、K-1 を先に取り込む。K-1・K-2 とも `protocol.ts` を変えるので、PR に「通信を変えた」と書く。

プライバシーポリシーの直し(Q-12)は束 K ではない。要件 R-55(束 A)に「運営の記録の消し方を変えるので、プライバシーポリシーも直す」とある。束 A が R-55 と同じ PR で `public/privacy.html`・`privacy.en.html` を直す。

## 2. K-1 版の確かめ(R-53、企画書29)

### 2.1 今の仕組みと問題
- 画面の版は `vite.config.ts` が `package.json` の版番号を `__APP_VERSION__` に埋め込む。サーバーは `server/index.ts` の `GAME_VERSION`(同じく `package.json`)を `init` で送る。`auth.ts` の `enterWorld` が違いを見つけると、`releaseNews.ts` の `promptReload` が帯を出す。押すかは本人まかせ。
- `releaseNews.ts` の `initReleaseNews` は、遊んでいる間5分ごとに `/api/status` を読み、`env.gameVersion` か `env.latestRelease` が違えば同じ帯を出す。
- これとは別に、`server/index.ts` の `APP_VERSION`(環境変数。62行)がある。中身は `git describe --tags --always` で、`/api/status` の `env.version` に出る(868行)。compose が `LIVE_VERSION` から渡す。`scripts/home-deploy.sh` は、この値で入れた版が動いているかを確かめる(19・35行)。入口のページは画面に「バージョン …」として出す。
- 版番号だけを比べるので、同じ版番号で作り直したときは気づけない。ワールドにつなぐまで比べない。入口のページ(`portal/`)は比べていない。
- 古い配布ファイルが読めないとき(`vite:preloadError`)は、`auth.ts` の `reloadOnStale` が1回だけ読み込み直す。
- 接続が切れたときは、サーバーが戻るのを待ってから、必ず `location.reload()` する(`auth.ts` の 276〜279行)。

### 2.2 版の署名と、誰が作るか
- 形: `<版番号>+<コミットの短い名前7文字>`(例 `3.0.0+0a13da2`)。
- 今の `APP_VERSION`・`LIVE_VERSION` は、役目(入れた版の確かめと表示)も値の作り方も変えずに残す。署名はそれとは別に持つ。`git describe` の値は、タグの付け方で形が変わり、VPS では手で `v2.1.0` のように打つので、比べる値には使わない。
- コミットは、イメージを作るときの引数 `BUILD_COMMIT` で渡す。`.dockerignore` が `.git` を外しているので、イメージの中ではコミットを読めないため。
- 署名を作るのは、それぞれの作る手順の中:
  - ゲームの画面: `vite.config.ts` が `package.json` の版番号と `process.env.BUILD_COMMIT` から作り、`__BUILD_ID__` として埋め込む。
  - 入口のページ: `Dockerfile` の `gateway` の段が、同じ形で作る(2.3)。
  - サーバー: `server/index.ts` が `GAME_VERSION` と環境変数 `BUILD_COMMIT` から `BUILD_ID` を組み、`/api/status` の `env.build` と `init.build` に入れる。画面の比べ方には使わない(2.4)。自宅への配置の確かめと管理画面のためのもの。
- `BUILD_COMMIT` がないとき(手元で作ったときなど): 画面と入口は、作った時刻を36進数にしたものを使う(例 `3.0.0+t5k2x9a`)。作るたびに値が変わるので、作り直しを見逃さない。サーバーは `dev` にする。
- `vite dev`(開発のサーバー)では `dev` にして、比べない。
- 暗号の署名ではない(企画書29のとおり)。

### 2.3 署名を置く場所
画面に埋め込んだ値と、いま配っている画面の値を比べる。サーバーのプロセスではなく、画面を配っている nginx に置いたファイルと比べる。理由: 公開サーバーでは、画面(入口のイメージ)とゲームのサーバーが別々に作られる。古いままになって困るのは、手元に残った画面である。

- `vite.config.ts`: 作った画面のフォルダ(`dist/`)に `build.json` を書き出す小さなプラグインを足す。中身は `{"build":"3.0.0+0a13da2","version":"3.0.0"}`。
- `Dockerfile`: `ARG` は段ごとに要る。`ARG BUILD_COMMIT` を次の3つの段に足す。どれも `npm ci` より後ろに置き、値が変わっても `npm ci` の控え(キャッシュ)が使えるようにする。
  - `live-build`(15〜20行。`/live/` の画面を作る段)
  - `build`(`web` の段のもと。nginx.conf で配る形)
  - `gateway`: `/usr/share/nginx/html/build.json` と `portal-build.js`(`self.PORTAL_BUILD="..."` の1行)を `RUN` で書き出す。入口のページは vite を通らないので、ここで作る。`portal/index.html` は `portal-build.js` を `portal.js` より先に読む。
- nginx: `deploy/nginx.gateway.conf` に `location = /build.json` と `location = /live/build.json`、`nginx.conf` に `location = /build.json` を足す。どれも `try_files $uri =404;`、`Cache-Control: no-store`、`include /etc/nginx/conf.d/security-headers.inc;` を付ける。今の `/live/` と `/` の `no-cache`、`assets/` の長い保存は変えない。
- compose: `docker-compose.yml` の `web`、`docker-compose.vps.yml` の `rivalines-web` の `build.args` に `BUILD_COMMIT: ${BUILD_COMMIT:-}`、`server`(VPS は `rivalines-server`)の `environment` に同じ値を足す。
- 手順:
  - `scripts/home-deploy.sh`: 入れる版のフォルダで `BUILD_COMMIT=$(git rev-parse --short=7 HEAD)` を作って渡す。配置のあとの確かめに、`/live/build.json` を `curl` で読み、`BUILD_COMMIT` が入っていることを足す(今の `/live/api/status` の確かめは残す)。
  - `docs/DEPLOY_VPS.md` の起動コマンド(48・52行)に `BUILD_COMMIT=$(git rev-parse --short=7 HEAD)` を足す。
  - `scripts/maintenance.sh` は、v2 から使っていない(DEPLOY_VPS.md の 6b)ので、触らない。設計書と PR にそう書く。
  - どれも運用に関わる変更なので、PR の説明に「運用に影響する」と書く。付け忘れても 2.2 の時刻の値になり、読み込み直しは働く。

### 2.4 比べるとき
新しいファイル `src/client/app/versionGuard.ts` にまとめる。`auth.ts`・`main.ts`・`releaseNews.ts` には、呼び出しの数行だけ足す(または外す)。

| とき | 比べるもの | 違ったら |
|---|---|---|
| ページを開いたとき(ログインの前。`auth.ts` の最初) | `build.json` と `__BUILD_ID__` | すぐ読み込み直す |
| 裏から表に戻したとき(`visibilitychange`。裏にいたのが5分以上・仮) | 同じ | 数えずに、すぐ読み込み直す(試作の6のとおり) |
| 前の画面に戻ってページが復元されたとき(`pageshow` で `persisted`) | 同じ | すぐ読み込み直す |
| 遊んでいる間、5分ごと(表にあるときだけ) | 同じ | 「新しい版に更新します」と出し、3秒(仮)数えてから読み込み直す |
| 接続が切れて、サーバーが戻ったあと、読み込み直す直前(`auth.ts` の 276〜279行) | 同じ | 今も必ず読み込み直しているので、違えば署名付きのアドレス(2.5)で読み込み直す。同じなら今までどおり |
| ワールドにつないだとき(`enterWorld`) | `init.version` と `__APP_VERSION__` が違うときだけ、`build.json` を読む | `build.json` が画面と違うときだけ読み込み直す。同じなら何もしない |

- `enterWorld` の扱いの理由: 更新の途中に、画面は新しくサーバーは古い瞬間がある(`web` は `server` のあとに作られるとは限らない)。そのとき画面を読み込み直しても直らないので、何もしない。サーバーが作り直されると接続が切れ、上の「接続が切れて…」で確かめ直す。
- `releaseNews.ts` の5分ごとの確かめは `versionGuard.ts` に寄せる。`env.gameVersion` を比べる部分は、`build.json` を比べる形に置き換えて消す。`env.latestRelease` が画面の知らない番号のときは、今と同じく帯を出す(更新情報だけを足して作り直したときのため。画面の署名も変わるので、多くは上の確かめで先に読み込み直される)。読み込みは1回にまとめる。
- `build.json` が読めないとき(電波がない、メンテナンス中の 503、古いサーバーで 404、JSON として読めない、`build` がない)は、比べずに何もしない。間違えて読み込み直しを続けないため。
- 裏にいた時間は、`document.hidden` になった時刻を覚えて測る。`main.ts` の `wasHidden` とは別に持つ。
- 1回に読むのは小さなファイル1つ(100バイトほど)。通信の量はほとんど増えない。

### 2.5 読み込み直し方
- アドレス: `location.replace` を使い、`URLSearchParams` で `v=<署名>` を付ける(署名の `+` がそのまま空白にならないよう、手で文字列をつながない)。ほかの値(入口の訪問元の `src` など)は残し、前の `v` だけ置き換える。古い画面が保存されていても、別のアドレスとして読み直させるため。
- 回数の上限: `sessionStorage` に `{ 目標の署名, 回数 }` を持つ。同じ署名で2回(仮)読み込み直しても合わなければ止める。そのときは今の `promptReload` の帯を出し、押すかは本人に任せる。署名が合ったら記録を消す。
- 今の `reloadOnStale`(配布ファイルが読めないときの1回)も `versionGuard.ts` に移し、同じ上限の記録を使う。2つの仕組みが重なって、読み込み直しを繰り返さないようにする。
- 遊んでいる途中の読み込み直しでは、確定した操作はサーバーにあるので消えない。線路を引いている途中など、まだ確定していない操作は消える。知らせの文もそう書く(試作の6)。

### 2.6 入口のページ(`portal/portal.js`)
- 開いたとき、`pageshow` で復元されたとき、裏から戻したとき(5分以上)に、`/build.json` を読んで `self.PORTAL_BUILD` と比べる。
- 違えば 2.5 と同じ上限で読み込み直す。上限の記録の名前は、ゲームの画面と分ける。表示は「新しい版を読み込んでいます」(試作の6)。
- 訪問の数え方: 開いたときの確かめは、今の `hit('visit')`(985行)のあとで行う。`hit` はタブごとに1回だけ数える(`sessionStorage` の `rivalines-hit`)ので、読み込み直したあとにもう一度数えることはない。読み込み直したあとの訪問元が「direct」になって数え直される心配もない。アドレスの `src` も 2.5 で残す。
- 入口のページは、ゲームの画面の `/live/build.json` までは見ない。ゲームの画面は、自分で比べる。

### 2.7 観戦ページ(決定)
観戦ページ(`watch.html`)には版の確かめを入れない(2027-01-01 PM の決定)。配信のコンテナは毎朝作り直され、そのたびに新しい画面を読むため。

### 2.8 通信の変更
`protocol.ts` の `init` に `build?: string` を足す(サーバーの値)。`protocol.ts` は束 D の持ち物なので、PR に「通信を変えた」と書く。

### 2.9 文言
- 新しい文: 「新しい版に更新します」(遊んでいる途中。試作Aの日本語の直しで決めた形。企画書29の「新しい版に切り替えます」は仮の文とみなす)、「新しい版を読み込んでいます」(開いたとき・入口のページ)、読み込み直しが止まったときの1行(試作の6の文)。
- 帯の今の文(「新しい版({version})が出ました。画面を再読み込みしてください。」「再読み込み」)はそのまま使う。
- JAPANESE_RULES.md の手順で決め、`docs/japanese-review/` に記録し、9言語の訳を付ける。入口のページの文は `portal.js` の各言語の表に足す。

## 3. K-2 ホーム画面に追加する手順の案内(R-52、企画書28)

### 3.1 出すとき
- 新規登録には入口が2つある。ゲームの画面の登録(`auth.ts` → `registerModal.ts`)と、入口のページの登録(`portal.js`)。どちらで登録しても1回だけ出すため、出したかどうかをサーバーのアカウントに持つ。
- アカウントの表(`ACCOUNT`)に列 `INSTALL_GUIDE_SEEN`(INTEGER、既定 NULL、出したら 1)を足す。束 A の `server/db/schema.ts` の手順の配列に、手順を1つ足す形にする。手順の番号は、取り込む直前に付け直す(00-interfaces.md の7章)。同じ手順の中で1度だけ、今あるアカウントをすべて「出した」にする(`UPDATE ACCOUNT SET INSTALL_GUIDE_SEEN = 1, UPDATED_BY = 0, UPDATED_AT = <その時刻>, UPDATE_COUNT = UPDATE_COUNT + 1`。`0` は束 A の `SYSTEM`)。手順は `PRAGMA user_version` で1度だけ当たるので、再起動しても繰り返さない。新しいアカウントだけに出す。
- `accountStore.ts` の行と型の写し(`Account` の `installGuideSeen?: boolean`)も足す。`accountStore.ts` は束 D の D5 も触るので、先に取り込まれた方の上に載せ替える。
- サーバーは `init` に `installGuide: true` を入れる。条件は「まだ出していない」こと。
- 画面は `enterWorld` で `init` を受けたら、地図を作る前(`startGame` の前)に案内を開く。閉じるのを待ってから地図に進む。企画書28の「ワールドに入る前」をこの形で満たす。新規登録のあとに出すときの閉じるボタンは「閉じてワールドに入る」(試作の5)。最初から押せる(仮のとおり)。
- 閉じたら、新しい通信 `{ type: 'installGuideSeen' }` を送る。サーバーは列に記録する。
- すでにアプリとして開いているとき(`display-mode` が `fullscreen` か `standalone`、または iPhone の `navigator.standalone`)は出さない。そのときも `installGuideSeen` を送る。アプリから登録した人に、あとで出さないため。

### 3.2 端末の見分け方と、出す手順
新しいファイル `src/client/app/installGuide.ts`(画面)と `installPlatform.ts`(見分け方。テストを付ける)。

| 見分け方 | 出す手順 | ボタン |
|---|---|---|
| iPhone の Safari(UA に iPhone、ほかのブラウザの印なし) | 画面の下の共有ボタン → 「ホーム画面に追加」 | なし |
| iPad の Safari(UA に iPad、または Macintosh でタッチができる) | 画面の上の共有ボタン → 「ホーム画面に追加」 | なし |
| iPhone・iPad のほかのブラウザ(UA に `CriOS`・`EdgiOS`・`FxiOS`) | アドレスバーの共有ボタン → 「ホーム画面に追加」。iOS 16.4 より前では Safari で開き直すよう案内する | なし |
| Android の Chrome・Edge | メニュー → 「ホーム画面に追加」または「アプリをインストール」 | 「ホーム画面に追加」(`beforeinstallprompt` を受けたとき) |
| Android の Firefox | メニュー → 「インストール」または「ホーム画面に追加」 | なし |
| パソコンの Chrome・Edge | アドレスバーのインストールのボタン | 「インストール」(`beforeinstallprompt` を受けたとき) |
| Mac の Safari(17 以降) | メニューの「ファイル」→「Dock に追加」(2027-01-01 PM の決定で追加) | なし |
| そのほか(パソコンの Firefox など) | 「このブラウザでは追加の手順を案内できません」の文だけ(PM の決定) | なし |

- 下の「ほかの端末」を開くと、ほかの手順も見られる。
- `beforeinstallprompt` は、ページを開いてすぐに来るので、`main.ts` の最初で受けて取っておく。ボタンを押すとブラウザの確認が出る。
- 各ブラウザのメニューの言葉は、ST で実機を見て確かめる(版で変わることがある)。
- 手順の絵は、端末の画面を自分で描いた SVG にする(`src/client/ui/install/` に置く)。ほかのサイトの画像は使わない。
- 言い方とボタンの名前は試作の5(iPad の共有ボタンは上、Android は「ホーム画面に追加」、パソコンは「インストール」)に合わせる。

### 3.3 「その他」から開く
- `installGuide.ts` は `openInstallGuide()` を出す。「その他」には、束 D の `registerOtherItem({ id, label, icon, order, open })` で「ホーム画面に追加」を足す。束 D の取り込みがまだのときは、今の「メニュー」に1行足しておき、束 D の取り込みのときに `registerOtherItem` に移す。
- 「その他」から開いたときは、出した記録に関係なく、いつでも開ける。閉じるボタンは「閉じる」。

### 3.4 manifest
`public/manifest.webmanifest` は今のままでよい(`display: fullscreen`、`display_override`、192・512 のアイコンがある)。インストールの確認が出る条件(HTTPS、manifest、アイコン)はそろっている。iPhone の `apple-touch-icon.png` もある。変える必要が出たら PR に書く。

### 3.5 文言
- 見出し、手順、ボタン(「ホーム画面に追加」「インストール」「閉じてワールドに入る」「閉じる」「ほかの端末」)。各社の案内の言葉(Apple・Google・Mozilla のヘルプ)に合わせ、JAPANESE_RULES.md の手順で決めて記録する。9言語。
- 手順の絵の中の文字は日本語と英語の2つだけを描き、ほかの言語は英語の絵を使う(仮)。絵は文の補助なので、手順は文で読める。

## 4. K-3 v1 の廃止の残り(R-20)
- コードの廃止は PR #382 で済んでいる(`docker-compose.v1.yml` の削除、入口の `/v1` を `/` へ、入口のボタンの削除、更新情報、`DEPLOY_VPS.md` の 5d)。
- 残りのコード: `src/client/connection/net.ts` の4行目の注釈は v1 があった頃の説明なので、事実に合わせて直す。ログインの鍵の名前は変えない(変えると全員がログアウトになる)。PR は K-1 に含める。
- 公開の日の作業: `DEPLOY_VPS.md` の 5d の手順どおり(v1 の控え → 手元に写して確かめる → v1 を止める → v3 に更新 → `/v1/` が `/` に移るのを確かめる → 片付け)。ユーザーの許可を取ってから行う。公開の手順書(R-62)に、この節を入れる。
- 確かめるテスト(`server/gatewayConf.test.ts`)は #382 で入っている。

## 5. テスト(PT・IT・ST)

### PT(単体)
- `versionGuard`: 署名が同じなら読み込み直さない。違えば読み込み直す。同じ署名で2回読み込み直したら止まり、帯を出す。合ったら記録を消す。`build.json` が読めないとき(例外、404、503、JSON として読めない、`build` がない)は何もしない。署名が `dev` なら比べない。
- アドレスの作り方: `v` を `URLSearchParams` で付け、`+` が `%2B` になる。ほかの値(`src` など)が残り、前の `v` だけ置き換わる。
- `enterWorld` の扱い: `init.version` が違っても、`build.json` が画面と同じなら読み込み直さない。
- 裏にいた時間: 5分未満では読まず、5分以上で読む。
- `installPlatform`: iPhone・iPad(iPadOS の Macintosh を含む)・iOS の Chrome・Edge・Firefox、Android の Chrome・Firefox、パソコンの Chrome・Edge、Mac の Safari、そのほかの UA を、正しく見分ける。アプリとして開いているかの判定。
- サーバー: 新しいアカウントは `installGuide: true`、出したあとは送らない。`schema.ts` の手順で、今あるアカウントが「出した」になり、6列の `UPDATE_COUNT` が1つ増える。手順は1度しか当たらない。古いセーブ・古い DB を読むテスト。
- `vite.config.ts` のプラグイン: `build.json` の中身が `__BUILD_ID__` と同じ。`BUILD_COMMIT` がないときは時刻の値になる。
- `server/gatewayConf.test.ts` に、`build.json` の location(no-store、404、security-headers)を足す。

### IT(結合)
`npm run build` で作った画面を配るサーバー(試験用の nginx か、`dist/` を配る静的なサーバー+試験サーバー)で試す。`vite dev` は署名が `dev` で比べないので使わない。Playwright で動かす。

- 画面を開いたまま、`build.json` を別の値に書き換える → 5分ごとの確かめ(時刻をずらす)で「新しい版に更新します」が出て、3秒後に新しい版になる。
- サーバーを止めて起動し直し、`build.json` を書き換えておく → つなぎ直しの直前に比べ、`v=` 付きのアドレスで読み込み直される。
- 裏に5分置いた扱いで、戻したときに数えずに切り替わる。
- `build.json` を書き換えたまま、画面は古いままにする → 2回で止まり、帯が出る。
- サーバーだけ古い版(`init.version` が違う)で、`build.json` は画面と同じ → 読み込み直さない。
- 入口のページでも同じ確かめ。訪問の数が1回しか増えない。
- 新規登録(ゲームの画面と入口のページの両方)→ ワールドに入る前に案内が出る → 「閉じてワールドに入る」で地図に進む → ログアウトしてログインし直すと出ない。
- アプリとして開いた扱い(`display-mode` を変える)では出ない。
- 「その他」から開ける(束 D の取り込み後)。

### ST(総合。実機はユーザー。Q-07・Q-11 の決定)
- iPhone の Safari、iPad の Safari、Android の Chrome、パソコンの Chrome・Edge、Mac の Safari で、案内どおりに追加でき、ホーム画面(Dock)から全画面で開ける。iPhone の Chrome と Android の Firefox は、メニューの言葉が案内と合っているかを見る。
- 自宅の v3 を作り直したあと、ホーム画面から開いたアプリが何も押さずに新しい版になる。同じ版番号で作り直しても切り替わる。
- v3 の公開の日に、VPS でも確かめる(ユーザーの許可を取って更新したあと): `https://<公開のアドレス>/build.json` と `/live/build.json` に新しい署名が出る。更新の前から開いていた画面(パソコンとスマホのホーム画面のアプリ)が、何も押さずに新しい版になる。`/v1/` が `/` に移る(4)。
- 公開の日に 4 の手順で v1 を片付ける。

## 6. 気をつけること
- 署名の付け忘れ: 2.2 の時刻の値になるだけで、読み込み直しは働く。ただし作るたびに1回読み込み直しが起きる。手順には `BUILD_COMMIT` を必ず書く。
- 更新の途中: 入口と画面とサーバーが別々に作り直される間に、値が混ざることがある。2.4 の `enterWorld` の扱いと 2.5 の上限で、読み込み直しが止まらなくなることはない。帯が出たら、本人が押せばよい。
- iPhone のホーム画面のアプリは、閉じても裏に残り、開いたときにページを読み直さないことがある。`visibilitychange` と `pageshow` で拾う。どちらも来ない場合は、5分ごとの確かめか、つなぎ直しで拾う。
- 案内を閉じる前にページを閉じた人: 列が記録されないので、次のログインでもう一度出る。1回だけ多く出るのは許す(企画書の「1回だけ」は、閉じたら出さないの意味として読む)。
- 束 D との重なり: `main.ts`・`protocol.ts` は束 D の持ち物。束 K は呼び出しの数行と型の数行だけ足し、PR に書く。
