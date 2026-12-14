# 開発の引き継ぎ(Claude Code から Codex へ)

作成: 2026-12-14 / 版: v1.4.0(develop は 54bc653)/ 

これまで Rivalines の開発は Claude Code が担当していた。この文書は、Codex が続きを担当するための引き継ぎ。守る決まりは [CLAUDE.md](../CLAUDE.md)(AGENTS.md から参照されている)が正本で、ここには「リポジトリを読んでもわからないこと」と「いまの状態」を書く。古い [HANDOVER.md](HANDOVER.md) は、ソロ版の時代(2026-11-17)の資料なので、構成の説明としてだけ読む。

## 1. 最初に読むもの
1. [CLAUDE.md](../CLAUDE.md): 必ず守ること(GitHub フロー・日本語の品質・返事の書き方)。
2. [docs/WORKFLOW.md](WORKFLOW.md)、[docs/MULTI_AGENT.md](MULTI_AGENT.md)、[docs/VERSIONING.md](VERSIONING.md)。
3. [docs/ARCHITECTURE.md](ARCHITECTURE.md)、[docs/ENVIRONMENTS.md](ENVIRONMENTS.md)、[docs/OPERATIONS.md](OPERATIONS.md)。
4. VPS を触る前に、[docs/DEPLOY_VPS.md](DEPLOY_VPS.md)を**最後まで**読む(§5 の事故の理由)。

## 2. 環境と置き場所
| 何 | どこ |
|---|---|
| 作業の場所 | 自宅サーバーの `~/projects/`。ブランチごとに git worktree(`simulator-multi-*`)。放置された worktree が多いので、不要なものは確認して整理する |
| Node | PATH に無い。`/home/moro/tools/node-dl/node-v22.23.5-linux-x64/bin`。Playwright は `/home/moro/tools/e2e/node_modules/playwright` |
| 試験サーバー | worktree で `PORT=8191 DATA_DIR=/tmp/... npx tsx server/index.ts` と `npx vite --host 0.0.0.0 --port 5200`(vite の転送先は 8191)。止めるときは、待ち受けポートの PID で止める。`pkill -f` は使わない(自分のシェルや、本稼働のコンテナ内の同名プロセスに当たる) |
| 家の検証環境(8092) | `~/projects/simulator-multi-rel`(main)から compose プロジェクト `simulator-multi` で動かす。本稼働のコードは `~/projects/rivalines-live`(タグ、またはコミット)。管理画面は VPN 内の専用ポート。鍵は `simulator-multi-rel/.env` の `ADMIN_KEY`。控えは `simulator-multi-rel/backups/` |
| 公開サーバー(VPS) | rivalines.com。接続先の名前は、リポジトリの外の `~/projects/rivalines-handover-private.md` に書いた。**自宅から入れない**(Tailscale に未参加)。VPS の操作は、ユーザーが VPS の端末で行う |
| ポート表 | `~/projects/ports.md` |
| 接続先の名前・VPN の住所 | リポジトリには書かない。`~/projects/rivalines-handover-private.md` |

## 3. 運用の決まり(ユーザーが決めたこと)
- ユーザーはコードを読まない。返事は、専門用語を避けた平易な短い日本語。見出し・表・絵文字・太字を重ねない。できたこと・確かめていないことを分けて書く。
- 反映の許可:
  - `develop` に取り込んだら、言われなくても、自宅のテストワールドへ配置してよい(`scripts/home-test-deploy.sh`。配置後に起動と配信を確かめて報告する)。
  - 自宅のメインワールドは、毎日午前(9時台)と午後(3時台)に、`develop` の最新へ反映してよい(変更があるときだけ)。この定時実行は Claude Code のセッション内の予定で、**引き継ぐと消える**。Codex 側で実行方法を決めるか、ユーザーに確認する。
  - VPS・本稼働の再起動や再ビルドは、止める内容を伝えて、許可をもらってから。
  - リリース(`main` への取り込み)は、ユーザーが「リリースして」と言ったときだけ。「マージして」は、宛先が `develop` の PR だけ。
- リリースノートは、SSMS のように端的に。版・日付・1項目1文で、事実だけ書く。
- 個人情報(メール・本名・IP・端末情報)を新しく保存しない。モデレーションは、公開されない管理用の経路(`ADMIN_KEY`)だけ。複数アカウントは規約で禁止、アカウント数に上限は無く、同時接続だけを制限する([OPERATIONS.md](OPERATIONS.md))。
- 外へ公開するもの(X の投稿、動画、お知らせ)は、文面を見せて了承を得てから出す。公式 X は `@rivalines_`。
- 秘密の値(各種キー・ストリーム キー・`.env`)は、チャット・コミット・PR に書かない。

## 4. いま進行中のこと
| 項目 | 状態 | 次にやること |
|---|---|---|
| PR #169 クラシックをビッグバンド風に(10曲の試作) | Draft。CI は緑。耳での確認が未 | 試験サーバー(5200 と 8191)が起動したままなので、聴いて確かめてもらう。違う旋律は `src/client/audio/classical.ts` の `theme` を直す。確認できたら Ready にして develop へ。最終的にクラシック50曲を次のリリースに足す。聴き終えたら、試験サーバーを PID で止める |
| PR #166 産業フェーズ1 | Draft。`INDUSTRY=1` のワールドだけ。自宅のテストワールドには、マージ前のブランチ(99582f2)が配置されている | 要件の正本は `docs/INDUSTRY.md`、絵の案は `docs/INDUSTRY_DESIGNS.md`(`feature/industry-phase1`)。産業はタイルを占める(小 2x2・中 3x3・大 4x4)と決定済み。PR 本文の「未決定」(VPS のテストワールドで有効にするか、人口の伸び・環境規制・混雑優先度をフェーズ1に入れるか、貨物運賃を経営画面で分けるか、数字の調整)は、ユーザーの返事を待つ。`develop` をテストワールドに配置し直すと産業が消えるので、そのときは一言伝える |
| PR #143 スマホの配置ウィンドウ修正の変更履歴 | 開いている | 内容を確かめて、問題なければ develop へ |
| YouTube 配信 | 仕組みは `stream/`(README あり)。Twitch は配信中。YouTube のストリーム キーが未設定 | ユーザーが `stream/set-key.sh youtube` でキーを入れる(キーはチャットに貼ってもらわない)。入れたあと、`ps aux \| grep ffmpeg` で配信が二重に走っていないか確かめる(いま動いている ffmpeg は docker の外のように見える。古いほうは PID で止める) |
| 新しく来た人がすぐ離れる問題 | 調査の途中 | §6 |

## 5. 過去の事故と、その教訓
- 2026-12-13、VPS の更新コマンドから proxy ファイルを抜いて実行させ、rivalines.com が 502 になった。別アプリ(trailpin)の Caddy が `rivalines-web` を名前で探していて、proxy ファイルが Caddy の通り道への所属を足している。更新は必ず `LIVE_VERSION=… NEXT_VERSION=… docker compose -f docker-compose.vps.yml -f docker-compose.proxy.yml up -d --build`。毎週火曜の自動メンテナンスは、動いているコンテナに記録された設定ファイルの一覧を引き継ぐので、記録が違うと再発する。ユーザーは強く怒った。手順を出す前に、説明書を最後まで読む。どの端末(VPS か自宅サーバーか)で打つかを書く。確かめていない原因は、推測だと言い切って書く。
- 動画を iPhone で見る人には、H.264 と AAC に変換してから渡す。Playwright の録画は音声が Opus で、iPhone では使えない。ホストに ffmpeg が無いので、`docker run --rm --network none --entrypoint ffmpeg ghcr.io/immich-app/immich-server:v3` を使う(`-vf fps=30 -c:v libx264 -pix_fmt yuv420p -c:a aac -movflags +faststart`)。

## 6. 次の大きな課題: 最初の5分
2026-12-14 の利用状況: 登録9人のうち、最初の駅を作ったのは3人、最初の路線は0人、「また来た」は0。新しい人の滞在は2〜4分ほど。登録画面で離れてはいない(開いた12回に対して登録9人)ので、問題は登録のあと、「次に何をすればいいか」にあると見ている。1人だけ、とても長く遊んでいる人がいて、遊んだ時間の平均を押し上げている。

提案(ユーザーに案内済み、着手の許可は未確認):
1. 登録直後の案内を見直す。最初の約束を「駅を2つ置いて、つなぐと電車が走る」の1つに絞る。
2. 何もない状態から始めない。置く場所のめどや、走っている電車が1本ある状態にする。
3. すべての道具に、ボタンの説明(吹き出し)を付ける。
4. 同じ流れの短い動画(1〜2分)を YouTube に載せ、ゲーム内と公式 X からリンクする。素材と変換の手順は `~/projects/rivalines-promo/`。
5. 数字は、管理画面で日ごとに見る。記録の方針は、日ごとの合計だけ(誰が・どこからは取らない)。公開サーバーの数字は、ユーザーが管理画面から見て教えてくれる。

最初にやること: 登録直後の画面と案内のコードを読み、駅を置くまでに足りないものを洗い出す。

## 7. その他
- 構成の要点(タイルは TypedArray、シミュレーションは決定論的、など)は [HANDOVER.md](HANDOVER.md) の §5 と [ARCHITECTURE.md](ARCHITECTURE.md)。
- 版番号は機能の PR では上げない。`CHANGELOG.md` の `## [未リリース]` に1行足す。
- 日本語の文章を足したら、`npm run check:ja` と [JAPANESE_QA.md](JAPANESE_QA.md) の10項目。日本語を直したら、英独仏のカタログの `ja:` キーも直す。
- コミットの作者のメールは、GitHub の noreply アドレス。他作品のコード・画像・文言はコピーしない。コード中のコメントは英語。
