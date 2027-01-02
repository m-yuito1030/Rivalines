# さくら VPS への公開手順

対象: Ubuntu 24.04・メモリ 4GB・docker 導入済み。ドメイン(例: rivalines.com)を取得済み。

## 1. DNS
ドメインの管理画面で、A レコードを VPS の IP アドレスに向ける。`@`(rivalines.com)と `www` の 2 つ。
反映の確認: `dig +short rivalines.com` が VPS の IP を返せばよい。

## 2. ポートを開ける
他のサービスが 80/443 を使っているので、Rivalines は別のポート(既定 8092。`.env` の `WEB_PORT`)で動かす。
さくらのコントロールパネルの「パケットフィルター」で、そのポートの TCP を許可する。VPS の中で ufw を使っている場合は:

    sudo ufw allow 8092/tcp

## 3. 取得と設定

    git clone https://github.com/m-yuito1030/rivalines.git
    cd rivalines
    cp .env.example .env
    nano .env     # DOMAIN と ADMIN_KEY(openssl rand -hex 24 で作る)を書く

## 4. 起動

    docker compose -f docker-compose.vps.yml up -d --build

初回はビルドに数分かかる。起動後、`http://VPSのIP:8092/` を開いて動作を確認する。
この状態は HTTP なので、パスワードが暗号化されない。**友人に試してもらう前に、必ず次の「HTTPS」にする**。ログ: `docker compose -f docker-compose.vps.yml logs -f`

## 4b. HTTPS(公開する前に必須)
- すでに 80/443 を使っているプロキシ(nginx など)があるなら、そこに「rivalines.com を `127.0.0.1:8092` へ渡す」1 件を足す。
  WebSocket(`/ws`)を通すため、`Upgrade` / `Connection` ヘッダーの転送も入れる。接続元の IP は `X-Forwarded-For` で渡す。
- 80/443 を使うものが他になければ、Caddy が証明書を自動で取る: `docker compose -f docker-compose.vps.yml --profile https up -d`

### 同じ VPS の別の Caddy に HTTPS を任せる場合
起動を次のコマンドに替える(`PROXY_NETWORK` は相手のネットワーク名。既定は trailpin_default)。

    docker compose -f docker-compose.vps.yml -f docker-compose.proxy.yml up -d --build

相手の Caddy の sites フォルダに、`deploy/rivalines.caddy.example` を `rivalines.caddy` として置き、`caddy validate` のあとで再読み込みする。

## 5. 更新

先に、出す版を自宅のメインワールドで確かめる([ENVIRONMENTS.md](ENVIRONMENTS.md))。公開サーバーには、リリースのタグを出す。

    bash scripts/backup.sh
    git fetch --tags
    git checkout v2.1.0                                                    # 出す版
    LIVE_VERSION=v2.1.0 BUILD_COMMIT=$(git rev-parse --short=7 HEAD) docker compose -f docker-compose.vps.yml up -d --build

別の Caddy に HTTPS を任せている VPS(上の 4b)では、**`-f docker-compose.proxy.yml` も必ず付ける**。付けないと、作り直した入口の部品が Caddy の通り道から外れて、サイトが 502 になる。

    LIVE_VERSION=v2.1.0 BUILD_COMMIT=$(git rev-parse --short=7 HEAD) docker compose -f docker-compose.vps.yml -f docker-compose.proxy.yml up -d --build

`BUILD_COMMIT` は版の署名に使う。開いたままの画面は、配っている `build.json` の署名と比べて、違えば自分で読み込み直す。付け忘れると作った時刻の値になり、読み込み直しは働くが、作るたびに1回読み込み直しが起きる。

サーバーは終了の合図を受けると世界を保存してから止まる。

v3 に上げるとき: ボリューム `rivalines-v2-data` は名前を変えずに使い続ける。v3 のサーバーが、最初の起動でその中の `accounts.db`・`chat.db`・`history.db` を `rivalines.db` の1つにまとめる(自宅のように別のボリュームには写さない)。v2 に戻すときは、更新の直前の控え(上の `bash scripts/backup.sh`)から戻す。v3 に上げる作業は、ユーザーの許可を取ってから行う。

## 5b. テストワールドの片づけ
2026-12-29 の決定で、テストワールドはなくした。新しい版は、自宅のメインワールドで確かめてから公開サーバーに出す([ENVIRONMENTS.md](ENVIRONMENTS.md))。`/next/` を開くと、入口に戻る。

テストワールドがあった版(v2.0.1 まで)から更新したときは、起動のあとに1回だけ、残った部品を片づける。`docker compose up` は、設定から消えた部品を止めない。

    docker rm -f rivalines-server-next

データも消すとき(元に戻せない。メインワールドのデータは `rivalines_rivalines-v2-data` で、別のもの):

    docker volume rm rivalines_rivalines-v2-next rivalines_rivalines-v2-shared

前の版(v2.0.1)に戻すときは、その版のコードでいつもの起動コマンドを打てば、テストワールドも作り直される。

## 5c. 旧バージョン(v1)を `/v1/` に移し、v2 をメインにする
v3 で v1 は廃止する(5d)。この節は v2 のときの記録。

当日の手順書(順番・確認・巻き戻しつき): [V2_CUTOVER.md](V2_CUTOVER.md)
2026-12-25 の決定: v1 はもう更新しない。ドメインは同じまま、`/` を v2、`/v1/` を v1 にする。v2 のログイン画面の「旧バージョンで遊ぶ」から v1 に入れる。

- v1 は `docker-compose.v1.yml` で、v2 とは別に動かす。コードは最後の v1 のリリースのまま変えない。アカウント・世界・管理画面(8094)も別。
- v2 は新しいデータ(`rivalines-v2-…` のボリューム)で始まる。v1 のアカウントは v2 では使えない。
- v2 の入口が `/v1/` を v1 に渡す。v1 が止まっていても v2 は動く。

**切り替え(1回だけ。ユーザーの許可を取ってから)。v2 のタグを付ける前に、必ず 1 を行う。**

1. 自動メンテナンスを止める: `sudo systemctl disable --now rivalines-maintenance.timer`。止めないと、夜中に v1 のデータのまま v2 に更新される。v1 と v2 を分けた形には、まだ対応していない。
2. バックアップを取る: `bash scripts/backup.sh`
3. 今の版とデータの名前を控える: `git -C ../rivalines-live describe --tags`(このフォルダがなければ `git describe --tags`)と、
   `docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' rivalines-server`
4. v1 のコードを取り出す: `git worktree add --detach ../rivalines-v1 <3 の版>`
5. つなぐためのネットワークを作る: `docker network create rivalines-link`
6. `.env` に書く:

       V1_SRC=../rivalines-v1
       V1_DATA_VOLUME=<3 のデータの名前>
       V1_ADMIN_KEY=<今までの ADMIN_KEY>
       V1_PUBLIC_URL=https://rivalines.com/v1/

   `LIVE_SRC` の行があれば消す(残すと、v2 のメインワールドが古いコードで動く)。
7. 今のサイトを止める: `docker compose -f docker-compose.vps.yml -f docker-compose.proxy.yml down`。**`-v` は付けない(データが消える)。** 2つのサーバーで同じデータを開かないよう、必ず止めてから次へ進む。
8. v1 を起動する: `docker compose -p rivalines-v1 -f docker-compose.v1.yml up -d --build`
9. v2 のコードに更新し、いつもの起動コマンドで v2 を起動する(5 を参照)。
10. 確かめる: `/` で v2 に登録して遊べる。`/v1/` で今までのアカウントに入れて、会社が残っている。

元に戻すとき: 両方を `down`(`-v` なし)してから、6 で消した `LIVE_SRC` を戻し、前の版のコードで、いつもの起動コマンドを実行する。

- 切り替えて2週間たったら、`/var/lib/rivalines-maintenance/backups` に残っている控えを消す(自動メンテナンスを止めると、古い控えが自動では消えない)。
- メモリ: 4GB の VPS で、大きな世界が2つ動く。切り替えの前に `docker stats --no-stream` で今の使用量を見る。上限は v1 が `V1_MEM_LIMIT`(既定 1500m)。
- バックアップは2つ要る。v1 は `CONTAINER=rivalines-v1-server BACKUP_DIR=$HOME/backups-v1 bash scripts/backup.sh`。
- v1 の新規登録を止めるときは、`.env` に `V1_REGISTER_PER_HOUR=0`。
- 前のアドレス `/live/` は v2 のメインワールドになる。

## 5d. 旧バージョン(v1)の廃止(v3.0.0 の公開のとき)
2026-12-31 の決定: v1 は v3.0.0 の公開と一緒に止める。v3 のコードには `docker-compose.v1.yml` がなく、入口は `/v1` より下をすべて `/` に移す。v1 のデータは控えを取ってから消す。

**v3 に更新する前に、まだ v2 のコードがある状態で始める(ユーザーの許可を取ってから)。** 2 だけは手元の端末で、ほかはすべて VPS(`ubuntu@ik1-407-35587`)の `~/rivalines` で打つ。v3 の公開の手順書から、この節を順に行う。

1. v1 の控えを取る: `CONTAINER=rivalines-v1-server BACKUP_DIR=$HOME/backups-v1 bash scripts/backup.sh`
2. 控えを手元に持ってくる(手元の端末で): `mkdir -p ~/backups/rivalines-v1 && scp 'ubuntu@ik1-407-35587:backups-v1/*' ~/backups/rivalines-v1/`。いちばん新しいファイルが最後まで読めるか(`tar tzf <ファイル> >/dev/null && echo OK` で OK が出るか)を確かめてから次へ進む。
3. v1 のデータの名前を控える: `grep ^V1_DATA_VOLUME .env`
4. v1 を止める: `docker compose -p rivalines-v1 -f docker-compose.v1.yml down`(`-v` は付けない。v1 のデータは外部のボリュームなので、`-v` でも消えないが、念のため)。v3 のコードには `docker-compose.v1.yml` がないので、このコマンドは v3 に更新する前に打つ。
5. v3 に更新する(5 のいつもの起動コマンド。proxy のファイルも付ける)。`/v1/` が `/` に移ることを確かめる:

       curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://rivalines.com/v1/
       # 301 https://rivalines.com/ が出る

   ブラウザで `/v1/` を開くと入口が出ること、`/` と `/live/` で v3 に入れることも見る。
6. 片付ける(元に戻せない。2 の控えが手元にあることを確かめてから):
   - `crontab -e` で、v1 の毎日の控えの行(`rivalines-v1-server` を含む行)を消す。残すと、毎晩の控えが失敗する
   - `docker volume rm <3 の名前>`
   - `docker network rm rivalines-link`(使っているコンテナが残っていると消えない。そのときは `docker network inspect rivalines-link` で何がつながっているかを見て、PM に相談する)
   - `docker image ls | grep rivalines-v1` で出たイメージを `docker image rm` で消す
   - `git worktree remove ../rivalines-v1`(フォルダがあれば)
   - `.env` から `V1_` で始まる行を消す
   - VPS の `$HOME/backups-v1` と `$HOME/backups-v1.log` を消す(控えは手元にある)
7. 確かめる: `docker ps -a | grep rivalines-v1` と `docker volume ls | grep <3 の名前>` が何も出さない。

元に戻すとき(6 の前だけ): v2 のコードに戻し、いつもの起動コマンドで v2 を起動してから、`docker compose -p rivalines-v1 -f docker-compose.v1.yml up -d` で v1 を起動する。6 のあとは、2 の控えからしか戻せない。v2 のコードに戻して v2 を起動したうえで、次の順に行う:

1. 控えを VPS に戻す(手元の端末で): `scp ~/backups/rivalines-v1/<ファイル> 'ubuntu@ik1-407-35587:'`
2. v1 のデータは外部のボリュームなので、先に作る: `docker volume create <3 の名前>`
3. 5c の 4〜6 をやり直す(v1 のコードの worktree、`rivalines-link` のネットワーク、`.env` の `V1_` の行)。4 の版は v1 の最後のリリースのタグ
4. 5c の 8 で v1 を起動する
5. 「6. バックアップ」の戻し方で控えを入れる。そのとき `C=rivalines-v1-server` にし、ファイルは 1 で戻したものにする

## 6. バックアップ(毎日)

    crontab -e
    # 次の 1 行を足す(毎日 4 時)
    0 4 * * * cd ~/rivalines && bash scripts/backup.sh >> ~/backups.log 2>&1

サーバーを動かしたまま実行してよい。DB は SQLite の機能で写し、壊れていないかを確かめてから1つのファイルにまとめる。**`/data` のファイルを `cp` や `tar` で直接写さない**(書き込みの途中を写すと、壊れた控えになる)。
控えにはパスワードのハッシュとログインの署名の鍵が入っている。本人だけが読める権限で保存されるので、変えない。14日で消える(いちばん新しい1つは残る)。

**戻し方**(今のデータは消える。先に今のデータの控えを取る):

    C=rivalines-server
    V=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' $C)
    docker stop -t 30 $C
    docker run --rm -i -v "$V":/data alpine sh -c 'find /data -mindepth 1 -delete && tar xzf - -C /data' < ~/backups/rivalines-<日時>.tar.gz
    docker start $C && docker logs --tail 20 $C

`EMAIL_KEY` は控えに入っていない。控えを取ったときと同じ鍵が `.env` にないと、起動しない。

## 6b. 自動メンテナンス(毎日)
毎日夜中の2時(日本時間)から30分、次を自動で行う。そのあいだ、利用者には「メンテナンス中」のページが出る。

1. 2つの世界を止めて保存し、本稼働のデータを控える(`/var/lib/rivalines-maintenance/backups`、14日分)
2. コードを更新する。テストワールドは `develop` の最新、メインワールドは最新のリリースのタグ(今の版を含まないタグには変えない)
3. OS を更新し、OS が求めるときだけ再起動する
4. 起動を確かめて、2時30分に公開する(早く終わっても、2時30分まで「メンテナンス中」のまま待つ)。新しい版が動かないときは前の版に戻す。それでも動かなければ、メンテナンス表示のままにする

v2 に切り替えたあとは使えない(`develop` は v1 なので、v2 のコードがあると何もせずに終わる)。新しい版が動いても、アカウントの数が減っていたら、前の版に戻す。

設定(一度だけ。サイトが動いている状態で):

    git switch develop && git pull
    sudo bash scripts/install-maintenance.sh                 # メインワールドは今のコードから始まる
    docker compose -f docker-compose.vps.yml up -d --build   # いつもの起動コマンド(proxy を使うときは -f docker-compose.proxy.yml も)

上の手順は、テストワールドと同じく、メインワールドも `git pull` した版で始まる。今動いている版のままにするなら、`sudo LIVE_REF=<コミットかタグ> bash scripts/install-maintenance.sh`。

- 記録: `journalctl -u 'rivalines-maintenance*'`
- 今すぐ実行: `sudo systemctl start --no-block rivalines-maintenance`
- やめる: `sudo systemctl disable --now rivalines-maintenance.timer`
- 表示だけ出す・消す: `bash scripts/maintenance.sh on` / `off`
- 再起動している数分は、サーバーそのものが止まるので、メンテナンスのページも出ない(接続エラーになる)
- 失敗の通知は送らない。2時30分を過ぎても開かないときは、記録(`journalctl`)を見る。30分の枠は、中断の期限ではなく公開の時刻なので、作業が長引くと、その分だけ遅れて開く
- アカウント・チャット・長期の記録は、SQLite の1つのファイル `/data/rivalines.db`。v2 の `accounts.db`・`chat.db`・`history.db` は、v3 の最初の起動で自動で写し、`*.before-merge` として14日残す(docs/OPERATIONS.md)。
- チャットの発言は120日で自動で消える。
- 会社・路線・ランキングの長期の記録は、記録してから180日(実際の日数)で自動で消える。バックアップには `/data` ごと入るので、別の作業は要らない。インデックスの作り直しも不要

## 7. 運営の操作(通報の確認・停止など)
運営用の API は外には出していない。サーバーの中から:

    docker compose -f docker-compose.vps.yml exec -e ADMIN_KEY="$(grep ^ADMIN_KEY .env | cut -d= -f2)" server npx tsx server/admin.ts reports

## メモ
- 接続元の IP は、手前のプロキシ → nginx → サーバーの順に X-Forwarded-For で渡る(登録・ログインの回数制限に使う)。
- アクセスログは残さない設定。IP アドレスは保存しない。
- メモリ: 本稼働 server 2.8GB・web 256MB・caddy 128MB。OS に約 500MB 残る。

## アカウントのメール(新規登録に必須)
新規登録の確認コード、パスワードの再設定、アドレスの変更の知らせを、メールで送る。**送信は自前**(`mail` コンテナ。`deploy/mail`)で、外部のサービスの契約は要らない。お知らせは Discord に出し、メールでは送らない。届くメールが迷惑メールフォルダに入ることは許容する(確認コードの画面で、フォルダを見るよう案内している)。

`.env` に書くもの:
```
DOMAIN=rivalines.com          送信元は no-reply@このドメイン になる
PUBLIC_URL=https://rivalines.com/
EMAIL_KEY=アドレスを暗号化する鍵(openssl rand -hex 32 で作る。32文字以上)
```
- VPS の構成は `EMAIL_REQUIRED=1` なので、`PUBLIC_URL` と `EMAIL_KEY` がそろうまで新規登録を受け付けない(登録済みの人のログインはできる)。自宅や手元ではメールを使わず、復旧コードを表示する登録になる。
- **`EMAIL_KEY` は途中で変えない。** 変えたりなくしたりすると、保存したアドレスを読めなくなる。`/data` のバックアップとは別の場所に控える(一緒に置くと、暗号化の意味がない)。

**DNS と逆引き(必ず設定する)。** 設定しないと、迷惑メールに入るのではなく、Gmail などに受け取りを断られることがある([Google の送信者のガイドライン](https://support.google.com/mail/answer/81126?hl=ja))。
1. コンテナを起動したあと、入れる値を表示する: `docker compose -f docker-compose.vps.yml exec mail show-dns`
2. ドメインの DNS に、表示された TXT を3つ入れる(DKIM・SPF・DMARC)。**SPF は1つのドメインに1つだけ。** rivalines.com には、メール転送用の `v=spf1 include:spf.improvmx.com ~all` がすでにあるので、足さずに `v=spf1 ip4:VPSのIP include:spf.improvmx.com ~all` に書き換える。MX は変えない。
3. さくらの VPS のコントロールパネルで、逆引きを `rivalines.com` にする([説明](https://manual.sakura.ad.jp/vps/controlpanel/reverse-hostname.html))。
4. DNS の画面に長い値を入れられないときは、`.env` に `DKIM_BITS=1024` を書き、鍵のボリューム(`rivalines-v2-mail-key`)を消してから作り直す。

- 25番ポートの外向きの通信が要る。さくらの VPS は、本登録から72時間ほどで開く([お知らせ](https://vps.sakura.ad.jp/news/op25b/))。外からの受信用のポートは開けない(コンテナは外に公開していない)。
- 確かめ方: 自分のアドレスで新規登録し、記録を見る: `docker logs rivalines-mail --tail 30`。`status=sent` は相手が受け取った(迷惑メールに入ることはある)。`status=bounced` は断られた、`status=deferred` は再送待ちで、理由が後ろに出る。記録のアドレスは、@ の前を伏せてある。
- 届かない相手があっても、登録の画面には出ない(送信待ちに入れた時点で「送りました」と表示する)。1時間たっても届けられないメールは捨てる。
- 断られることが多いときは、外部の送信サービスに切り替えられる: `.env` に `MAIL_API_KEY`(Resend 互換。別のサービスは `MAIL_API_URL` も)を書く。その場合は、プライバシーポリシーの7を直す。別のメールサーバーを経由するなら `MAIL_RELAYHOST=[ホスト]:ポート`(ログインの要らないものだけ)。
- 有効かどうかは `/api/status` の `mail` で分かる。同じアドレスに送るのは、用件(登録・変更・再設定)ごとに1時間に3通まで。全体では、用件ごとに1時間に200通まで(サーバーの環境変数 `MAIL_PER_HOUR`)。確認コードは30分有効で、5回間違えると使えなくなる。

## 人かどうかの確認(Cloudflare Turnstile)
新規登録とログインに、Cloudflare Turnstile の確認を付けられる。**鍵を2つ設定したときだけ有効**(どちらかが空なら確認しない)。
1. Cloudflare のダッシュボード → Turnstile → サイトを追加(ドメインに `rivalines.com`)。ウィジェットの種類は「Managed」でよい。
2. 出てきた「サイトキー」(公開してよい)と「シークレットキー」(秘密)を、サーバーの `.env` に書く。**シークレットキーは `.env` 以外に書かない・貼らない。**
   ```
   TURNSTILE_SITE_KEY=サイトキー
   TURNSTILE_SECRET_KEY=シークレットキー
   ```
3. `docker compose -f docker-compose.vps.yml up -d server`(本稼働のサーバーを作り直す)。確認が出ない/出るは、`/api/status` の `captcha` で分かる。
- 画面(ポータルとゲームのログイン)は、`/api/status` からサイトキーを読んで、確認を出す。確認に失敗したときは、登録・ログインを断る。
- Cloudflare に届かないときは、確認なしで通す(障害でログインできなくなるのを避けるため。ログに `[captcha]` が出る)。
- 入口の `Content-Security-Policy`(`security-headers.conf`)は、`challenges.cloudflare.com` を許可してある。
- テスト用の鍵(Cloudflare が公開): サイトキー `1x00000000000000000000AA` / シークレット `1x0000000000000000000000000000000AA`(常に成功)。
