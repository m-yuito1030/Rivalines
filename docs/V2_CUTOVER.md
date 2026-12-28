# v2 を本番(VPS)に出す手順書

対象: さくら VPS(`ubuntu@ik1-407-35587`)の rivalines.com。いまの本番は v1。これを `/v1/` に移し、v2 を `/` に出す。
元になる説明は [DEPLOY_VPS.md](DEPLOY_VPS.md) の 5c。この文書は、当日そのまま上から打てるように、順番・確認・戻し方を足したもの。
**VPS には自宅から入れない。VPS の操作は、すべてユーザーが VPS の画面で打つ。** コマンドを出す側は、どの端末で打つかを必ず書く。

- VPS の作業フォルダは `~/rivalines`(以下 `$R`)。Compose のプロジェクト名は `rivalines`。
- 以下の `<V2タグ>` は v2 のタグ(版を上げる PR をマージして付けたもの)、`<いまのv1の版>` は手順 3 で控える値に読み替える。
- コマンドは、特に書かない限り `cd ~/rivalines` のあとに打つ。

## 0. 進め方の約束
- 日時: 当日 19:00 開始。停止(サイトが開かない時間)は 10〜20 分を見込む。
- 開始の判断(Go / No-Go)は 17:00。次の 4 つがそろっていなければ、延期する。
  1. 版を上げる PR がマージされ、`<V2タグ>` が付いている。
  2. メールの事前確認(2 章)で、自分のアドレスに試しメールが届いた。
  3. `.env` が 3 章のとおり整っている。
  4. 直前の控え(バックアップ)が取れて、中身が読める。
- 巻き戻しの判断: 開始から 90 分たっても 6 章の合格条件が満たせなければ、8 章で v1 に戻す。無理に直し続けない。
- 失敗したら、v1 のデータは消えない(v2 は v1 のデータを開かない。v2 は新しいボリュームで始まる)。

## 1. 前日までに(私=開発側、ユーザー=VPS 側)
開発側(Claude):
- 版を上げる PR(`package.json`、`CHANGELOG.md`、`src/shared/releaseNews.ts` の 9 言語)を出して、CI が緑でマージする。
- `<V2タグ>` を付ける(ユーザーの許可を取ってから)。
- `npm run check` が通ることを確かめる。
- この手順書を最新にする(版・日時の穴埋め)。

ユーザー(VPS):
- VPS の空きを確かめる(ビルドで 3GB ほど使う)。

      df -h /
      free -m
      docker stats --no-stream

  ディスクの空きが 5GB 未満、またはメモリの「available」が 1GB 未満なら、先に相談する。4GB の VPS で、v1(上限 1500m)と v2 の本稼働(上限 2800m)とテストワールド(上限 400m)が同時に動く。上限の合計は 4GB を超えるので、実際の使用量が足りるか、`docker stats` の値で見る。足りなければ、テストワールドを止める(`docker compose ... stop server-next`)か、`.env` に `V1_MEM_LIMIT=1000m` を書く。
- いまの v1 のデータの名前と版を控える(手順 3 と同じ。前もって見ておくと、当日の迷いが減る)。
- Cloudflare Turnstile の鍵が `.env` にあることを確かめる(`grep -c '^TURNSTILE_' .env` が 2)。

## 2. メールの事前確認(前日〜当日昼まで。サイトは止めない)
v2 は新規登録にメールが必須なので、メールが届かないと、誰も登録できない。切り替えとは別に、先に確かめる。いま動いている v1 には触らない。

**VPS で打つ。**

2-1. 25 番ポート(外向き)が開いているか。

    timeout 10 bash -c '</dev/tcp/gmail-smtp-in.l.google.com/25' && echo OPEN || echo CLOSED

`CLOSED` なら止める。さくらは本登録から 72 時間ほどで開くはずなので、本登録の日を確かめ、開かないときは、外部の送信サービスに切り替える(DEPLOY_VPS.md の「アカウントのメール」。プライバシーポリシーの書き換えが要る)。

2-2. v2 のコードを別のフォルダに取り出す(本番のフォルダは触らない)。

    git clone --depth 1 -b develop-v2 https://github.com/m-yuito1030/Rivalines.git ~/rivalines-mail-try

(タグが付いたあとなら `-b <V2タグ>` にする。)

2-3. 試し用の送信コンテナを起動する。署名の鍵は、本番の Compose が使う名前のボリュームに入れる(切り替え後も同じ鍵を使うので、DNS に入れた値がそのまま有効になる)。

    cd ~/rivalines-mail-try
    docker build -t rivalines-mail-try deploy/mail
    docker run -d --name rivalines-mail-try --restart unless-stopped \
      -e MAIL_DOMAIN=rivalines.com \
      -v rivalines_rivalines-v2-mail-key:/keys \
      rivalines-mail-try

2-4. DNS に入れる値を出す。

    docker exec rivalines-mail-try show-dns

2-5. **ユーザーが DNS とコントロールパネルを設定する。**
- Xdomain の DNS に DKIM の TXT を足す(名前 `rivalines._domainkey.rivalines.com`、値は 2-4 の表示)。
- SPF は 1 つにまとめる。いまの `v=spf1 include:spf.improvmx.com ~all` を `v=spf1 include:spf.improvmx.com ip4:153.127.18.91 ~all` に書き換える(2 つ並べない)。
- DMARC はいま `p=reject`。テストが通るまで `p=none` に下げてもよい。通ったら戻す。
- さくらのコントロールパネルで、153.127.18.91 の逆引きを `rivalines.com` にする。

2-6. 反映を確かめる(どの端末でもよい)。

    dig +short TXT rivalines._domainkey.rivalines.com
    dig +short TXT rivalines.com
    dig +short -x 153.127.18.91

DKIM の値が出ること、SPF が 1 行で `ip4:153.127.18.91` を含むこと、逆引きが `rivalines.com.` になることを見る。

2-7. 自分のアドレスに試しメールを送る(`you@example.com` は自分のアドレスに読み替える)。

    docker exec -i rivalines-mail-try sh -c 'printf "From: Rivalines <no-reply@rivalines.com>\nTo: you@example.com\nSubject: Rivalines mail test\n\nThis is a test.\n" | sendmail -f no-reply@rivalines.com you@example.com'
    sleep 20; docker logs rivalines-mail-try --tail 20

`status=sent` で、受信箱か迷惑メールに届けば合格。`status=bounced` は断られた(DMARC・SPF・逆引きを見直す)、`status=deferred` は再試行待ち。迷惑メールに入るのは許容する(ユーザー決定)。Gmail でも試し、「メッセージのソース」で SPF・DKIM・DMARC がすべて `PASS` か見る。

2-8. 終わったら、試しコンテナだけ消す。**鍵のボリューム(`rivalines_rivalines-v2-mail-key`)は消さない**(消すと、DNS に入れた DKIM が使えなくなる)。

    docker rm -f rivalines-mail-try
    rm -rf ~/rivalines-mail-try

## 3. 当日の準備(18:00〜。サイトはまだ止めない)
**VPS で打つ。**

3-1. `.env` を整える。書き換える前に、いまの `.env` を控える。

    cd ~/rivalines
    cp .env ~/env-before-v2.bak && chmod 600 ~/env-before-v2.bak

`.env` に次を書く(`nano .env`)。

    DOMAIN=rivalines.com
    PUBLIC_URL=https://rivalines.com/
    EMAIL_KEY=<openssl rand -hex 32 で作った値>
    V1_SRC=../rivalines-v1
    V1_DATA_VOLUME=<手順 3-3 で控えるデータの名前>
    V1_ADMIN_KEY=<いまの ADMIN_KEY と同じ値>
    V1_PUBLIC_URL=https://rivalines.com/v1/

- `LIVE_SRC` の行があれば**消す**(残すと、v2 のメインワールドが古いコードで動く)。
- `ADMIN_KEY`、`USAGE_WEBHOOK_URL`、`TURNSTILE_*`、`PROXY_NETWORK`、`WEB_PORT` は、いまの値のまま変えない。
- `EMAIL_KEY` は作ったらすぐ、**VPS の外**(パスワード管理アプリなど)にも控える。**途中で変えると、保存したアドレスが読めなくなる。** データの控えには入らない。

確認:

    grep -E '^(DOMAIN|PUBLIC_URL|V1_SRC|V1_DATA_VOLUME|V1_ADMIN_KEY|V1_PUBLIC_URL|LIVE_SRC)=' .env
    grep -c '^EMAIL_KEY=.\{32,\}' .env        # 1 が出ればよい

3-2. v1 の控えを取る(まだ v1 のコードで動いている状態で)。

    bash scripts/backup.sh
    ls -la ~/backups | tail -3

出来上がったファイルの中身が読めることを確かめる。

    tar tzf ~/backups/$(ls -1t ~/backups | head -1) | head

3-3. いまの版とデータの名前を控える。

    git -C ../rivalines-live describe --tags 2>/dev/null || git describe --tags
    docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' rivalines-server

1 行目が `<いまのv1の版>`、2 行目が `V1_DATA_VOLUME`。いま作業フォルダが指している枝も控える(`git branch --show-current`。空なら `git rev-parse HEAD`)。**3 つとも紙かメモに書き残す**(巻き戻しで使う)。`.env` の `V1_DATA_VOLUME` に 2 行目を書き込む。

3-4. 自動メンテナンスを止める(**v2 のタグを VPS に持ち込む前に必ず**)。止めないと、夜中に v1 のデータのまま v2 に更新される。

    sudo systemctl disable --now rivalines-maintenance.timer
    systemctl is-active rivalines-maintenance.timer     # inactive が出ればよい
    systemctl is-active rivalines-maintenance           # inactive が出ればよい(動いていたら終わるまで待つ)

3-5. v2 のビルドを先に済ませて、停止の時間を短くする。v2 のコードを別のフォルダに取り出して、別のプロジェクト名でビルドする。動いているサイトには触らない(層のキャッシュだけが使い回される)。

    git clone --depth 1 -b <V2タグ> https://github.com/m-yuito1030/Rivalines.git ~/rivalines-v2-build
    cd ~/rivalines-v2-build
    cp ~/rivalines/.env .env
    docker compose -p rivalines-prebuild -f docker-compose.vps.yml -f docker-compose.proxy.yml build
    cd ~/rivalines

(ビルドが失敗するなら、ここで気づけるので、当日の本番の停止中に失敗するより安全。成功したら `rm -rf ~/rivalines-v2-build` で消してよい。)

3-6. v1 のコードを取り出す(いまの版のまま)。

    git worktree add --detach ../rivalines-v1 <いまのv1の版>
    ls ../rivalines-v1/Dockerfile                        # あること

3-7. つなぐためのネットワークを作る(すでにあれば何もしない)。

    docker network inspect rivalines-link >/dev/null 2>&1 || docker network create rivalines-link

3-8. お知らせ。ユーザーが、停止の予告を出す(Discord など)。文面はユーザーが決める。

## 4. 切り替え(19:00。ここから、サイトが開かなくなる)
**VPS で打つ。** 打つたびに、結果を貼ってもらい、次へ進む前に確認する。開始の時刻を控える。

4-1. 今のサイトを止める。**`-v` は付けない(データが消える)。**

    cd ~/rivalines
    docker compose -f docker-compose.vps.yml -f docker-compose.proxy.yml down
    docker ps --format '{{.Names}}' | grep -E '^rivalines-' || echo "rivalines のコンテナはありません"

「ありません」と出ること。2 つのサーバーで同じデータを開かないよう、必ず止めてから次へ進む。

4-2. v1 を起動する。

    docker compose -p rivalines-v1 -f docker-compose.v1.yml up -d --build
    docker logs rivalines-v1-server --tail 20

世界とアカウントが読み込まれた記録があること(アカウント数が今までと同じ)。

4-3. v2 のコードにする。

    git fetch --tags
    git checkout <V2タグ>
    git describe --tags                                  # <V2タグ> が出ること

4-4. v2 を起動する。**proxy ファイルを必ず付ける**(抜くと、別の Caddy から見えなくなり 502 になる)。

    LIVE_VERSION=<V2タグ> NEXT_VERSION=<V2タグ> docker compose -f docker-compose.vps.yml -f docker-compose.proxy.yml up -d --build
    docker ps --format '{{.Names}} {{.Status}}' | grep rivalines-

`rivalines-web`・`rivalines-server`・`rivalines-server-next`・`rivalines-mail`・`rivalines-v1-web`・`rivalines-v1-server` がすべて Up であること。「volume ... already exists but was not created by Docker Compose」という警告が、メールの鍵のボリュームについて出るのは、2 章で先に作ったためで、正常。

4-5. 起動の記録を見る。

    docker logs rivalines-server --tail 30
    docker logs rivalines-mail --tail 10

エラーがないこと。最初の起動は世界を作るため、数十秒かかる。

## 5. 入口まわりの確認(サイトが開くか)
**どの端末でもよい。**

    curl -s https://rivalines.com/api/status | head -c 600; echo
    curl -sI https://rivalines.com/v1/ | head -3
    curl -s -o /dev/null -w '%{http_code}\n' https://rivalines.com/

- `/api/status` に v2 の版(`<V2タグ>`)が出ること。`mail` が有効、`captcha` が有効であること。
- `/v1/` が 200 か 301 で返ること。
- `/` が 200 で返ること。502 が返るなら、`-f docker-compose.proxy.yml` の付け忘れを疑う(4-4 をやり直す)。

## 6. 動作の確認(合格条件)
ユーザーが、ブラウザ(パソコンとスマホ)で確かめる。すべて満たせば合格。

1. `/` を開く。ログイン画面に「旧バージョン」ボタンがある。
2. 新規登録。メールアドレスを入れ、確認コードが届き(迷惑メールも見る)、登録できる。
3. ゲームに入り、道路を引き、バスを走らせる。数分動かしても落ちない。
4. 一度ログアウトして、メールアドレスでログインできる。
5. 「旧バージョン」から `/v1/` に入り、**今までのアカウント**でログインできる。会社が残っている。
6. パスワードを忘れた操作で、再設定のメールが届く。
7. 運営の画面(`ADMIN_UI_HOST_PORT`、SSH のトンネル経由)が開く。
8. `docker stats --no-stream` で、メモリが上限に近づいていない。10 分後にもう一度見る。
9. `docker logs rivalines-mail --tail 30` に `status=bounced` が続いていない。

## 7. 切り替えのあと
- 自動メンテナンスは**再開しない**(6b の説明どおり、v2 では使えない)。以降の更新は手で行う。
- 毎日のバックアップ(cron)は、v2 の `rivalines-server` に対してそのまま動く。v1 のぶんを足す。

      crontab -e
      # 次の 1 行を足す(毎日 4 時 10 分)
      10 4 * * * cd ~/rivalines && CONTAINER=rivalines-v1-server BACKUP_DIR=$HOME/backups-v1 bash scripts/backup.sh >> ~/backups-v1.log 2>&1

- 翌朝: 控えが 2 つ(`~/backups` と `~/backups-v1`)できていること、`docker logs rivalines-mail --tail 50` に `bounced` が多くないこと、`docker stats` を確かめる。
- 切り替えて 2 週間たったら、`/var/lib/rivalines-maintenance/backups` の古い控えを消す。
- v1 の新規登録を止めたいときは、`.env` に `V1_REGISTER_PER_HOUR=0` を書き、`docker compose -p rivalines-v1 -f docker-compose.v1.yml up -d` で反映する。

## 8. 巻き戻し(v1 に戻す)
判断は 0 章のとおり。**v1 のデータは v2 が開かないので、戻しても失われない。** 戻すと、v2 で作ったアカウントと世界は使えなくなる(データは残るので、あとでまた v2 に出せる)。

**VPS で打つ。**

    cd ~/rivalines
    docker compose -f docker-compose.vps.yml -f docker-compose.proxy.yml down       # v2 を止める(-v は付けない)
    docker compose -p rivalines-v1 -f docker-compose.v1.yml down                    # 移した v1 を止める(-v は付けない)
    git checkout <いまのv1の版>                                                    # 枝を控えてあれば、その枝へ戻してもよい
    cp ~/env-before-v2.bak .env                                                     # v2 に出す前の .env(LIVE_SRC の行もここに戻る)
    LIVE_VERSION=<いまのv1の版> NEXT_VERSION=<いまのv1の版> docker compose -f docker-compose.vps.yml -f docker-compose.proxy.yml up -d --build

確認: `curl -s https://rivalines.com/api/status`、ブラウザで今までのアカウントにログインできる。自動メンテナンスを戻すなら `sudo systemctl enable --now rivalines-maintenance.timer`。

v2 のボリューム(`rivalines_rivalines-v2-data` など)は**消さない**。メールの鍵のボリュームも消さない。

## 9. 関連して、決まっていないこと(切り替えを止める条件ではない)
- VPS の `token.secret` が、公開リポジトリの履歴(2026-12-12、コミット 662c3c0)に残る値と同じかの確認。v1 は残るので、同じ場合は、v1 のログインの署名の鍵が公開されている状態になる。ユーザーに、ハッシュだけを比べてもらう。v2 は新しいボリュームで鍵を作るので影響しない。
- 履歴を消すかどうかの判断。
- 版番号と、`main` への取り込みの方法(v2 のタグを `develop-v2` に付けるか、`main` を v2 に置き換えるか)。
