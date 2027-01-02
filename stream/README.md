# YouTube・Twitch への配信

自宅のサーバーで観戦ページを開き、その映像を YouTube と Twitch に送り続ける(片方だけでもよい)。パソコンで OBS を開いておく必要はない。

## 必要なもの
- YouTube でライブ配信を有効にしてあること(初回は、有効になるまで最大24時間かかる)、または Twitch のアカウント(二段階認証が必要)
- 配信する世界のサーバーに、観戦ページがあること
- docker と、映像の圧縮ができる GPU(Intel の内蔵 GPU で可。`/dev/dri/renderD128`)

## 音楽と権利の表示
ゲームの曲(自作のジャズ)を順番に流し、曲名を左上に表示する。楽器の音源は表示が必要な素材なので、YouTube の概要欄と Twitch のパネルに次の文を載せる。

```
Music: original tunes from Rivalines
Instrument samples: FluidR3_GM by Frank Wen (CC BY 3.0) https://creativecommons.org/licenses/by/3.0/us/ (pitch, length and loudness changed)
```

## 開始
サーバーの端末で:

```sh
cd stream
./set-key.sh twitch    # Twitch の「ストリーム キー」(ダッシュボード → 設定 → 配信)
./set-key.sh youtube   # YouTube Studio の「ライブ配信」に表示されるキー
```

キーを貼り付けて Enter を押すと、配信が始まる。両方設定すれば、同じ映像が両方に流れる。キーは `~/.config/rivalines-stream.env` にだけ保存される。**キーは他人に見せない。**

## 止める・再開する
```sh
docker stop rivalines-stream
docker start rivalines-stream
```

サーバーを再起動しても、自分で止めていなければ配信は再開する。映す世界がメンテナンス中のときは、終わるまで待ってから再開する。
画面が一色のまま2分、または止まったまま5分たつと、自動で起動し直す。
メモリの上限(2GiB)に達してプロセスが終わらされたときは、5秒ごとに見ているコンテナの `memory.events` の `oom_kill` の数が増えるので、すぐ起動し直す。止まった理由は記録に「止まった理由: oom」(`flat` は一色、`still` は止まった画面)と出る。終わるときは、直接の子と、その子が作ったプロセス(`/proc/<pid>/status` の Name と PPid でたどる)に終わりの合図を送り、10秒待っても残るものは強制終了する。

## 調子が悪いとき
```sh
docker logs --tail 50 rivalines-stream
```

## 配信せずに試す
配信中のコンテナ(`rivalines-stream`)とは別の名前の、試験用のコンテナで録画だけをする。試験用のコンテナには配信キーを渡さず(`compose.test.yml` でキーを空にする)、YouTube と Twitch には何も送らない。配信中のコンテナと同じ GPU を使うので、1回数分だけ動かし、終わったらすぐ消す。

```sh
cd stream
mkdir -p ~/rivalines-stream-test          # 録画の置き場所(コンテナの /out)
export RENDER_GID="$(getent group render | cut -d: -f3)" VIDEO_GID="$(getent group video | cut -d: -f3)"
./test.sh build
TEST_FILE=/out/$(date +%Y%m%d-%H%M).mp4 SITE=http://192.168.1.200:8092/next/ ./test.sh up -d
docker logs -f rivalines-stream-test      # 録画が終わるとコンテナも終わる(既定は20秒。TEST_SECONDS で変える)
./test.sh down                             # 必ず消す
```

- 試験用のコンテナは、必ず `./test.sh` で動かす。`test.sh` はいつも別のプロジェクト名(`rivalines-stream-test`)と `compose.test.yml` を付けるので、配信中のコンテナは作り直されない。`docker compose` をそのまま使わない。
- 変えられる値(`compose.test.yml` だけにある。配信の `compose.yml` の値は固定): `STREAM_RESTART`(試験用の既定は `no`。上限で落ちたあとの起動し直しを確かめるときだけ `unless-stopped`)、`STREAM_MEM`(メモリの上限。既定は `2g`)、`STREAM_OUT`(録画の置き場所。既定は `~/rivalines-stream-test`)。
- 録画の確かめ方: `ffprobe -v error -count_frames -select_streams v:0 -show_entries stream=nb_read_frames -of csv=p=0 <録画>` でコマの数(20秒なら600)。`ffprobe -v error -show_entries stream=codec_type,duration -of csv=p=0 <録画>` で映像と音の長さを比べる。色味は、変更の前と後の録画から同じ秒の1枚を `ffmpeg -ss 10 -i <録画> -frames:v 1 <画像>.png` で取り出して並べる。
- 前のやり方と比べる: `VAAPI_SCALE=0`(画面の色の変換を CPU でする。既定の `1` はグラフィックスでする)、`ANGLE=gl-egl`(ブラウザの描き方を前と同じにする。既定は `swiftshader` で、初めからソフトで描く)を `./test.sh up -d` の前に付ける。
- `VAAPI_SCALE=1` で ffmpeg が始まってから10秒以内に失敗し、その出力にフィルターか VAAPI の失敗が出ていたときは、記録に「今までの方法で起動し直します」と出て、前のやり方で続く。YouTube・Twitch への接続の失敗などでは切り替えない。
- 起動してから地図が映るまで(1秒ごとに画面を見て、一色でない画面が3回続けて変わるまで)は、録画と配信を始めない。60秒(`MAP_WAIT`)待っても映らなければ、画面が一色のままなら配信を始めずに起動し直し、一色でなければそのまま始める。待っている間にブラウザなどが終わったときも、すぐ起動し直す。
- 試験用のコンテナを動かしているあいだは配信が重くなるので、`docker logs --tail 50 rivalines-stream` でコマ落ちの警告が出ていないかを見る。

## 重さを測る
`measure.sh` は、コンテナの中の CPU とメモリを10秒測って、1行の JSON で出す。

```sh
docker exec rivalines-stream-test measure.sh                           # 試験用のコンテナ
docker exec -e MEASURE_SECONDS=60 rivalines-stream-test measure.sh     # 60秒の平均
```

- 配信中のコンテナ(`rivalines-stream`)を測るのは、ユーザーの許可を取ってから。イメージを作り直さずに、取り込み済みの `measure.sh` を `stream/` で `docker exec -i rivalines-stream bash -s < measure.sh` として渡して測る。
- 1時間ごとに記録する cron を足すのも、ユーザーの許可を取ってから。
- 出す値:
  - `cpu_pct`: コンテナ全体の CPU(cgroup の `cpu.stat` の `usage_usec` の差。100 で1コア分)
  - `mem.anon_shmem`・`mem.anon_shmem_mib`: 目標に使うメモリ(`memory.stat` の anon + shmem)。`mem.file` はページキャッシュで、配信の重さとは関係なく増えるので目標には使わない
  - `oom_kill`: メモリの上限でプロセスが終わらされた回数(`memory.events`)
  - `memfd`: 開いている memfd の数の合計。`tmpfs`: コンテナの中の tmpfs の使用量
  - `procs`: 測り終えたときにあるプロセスごとの名前・親・RssAnon・RssShmem(kB)・CPU 時間の合計(秒)と、測った間の CPU・memfd の数。測っている間に起きたプロセスは、測った間の CPU(`cpu_pct`)が `null` になる。測っている間に終わったプロセスは出ない
- 企画書と同じ測り方: 同じ時間帯に10分ずつ3回(`MEASURE_SECONDS=600`)。

## 配信キーの扱い
配信キーは、配信のプロセスの引数と環境変数に入っている。調べるときも、次のものは見ない・出さない・使わない。

- `/proc/<pid>/cmdline`・`/proc/<pid>/environ`、`ps aux` や `ps` の args・command の列、`top` の引数の表示(`c` キー)
- `pkill -f`・`pgrep -f`、`docker inspect`、`docker exec … env`、`docker compose config`

プロセスの名前は `/proc/<pid>/status` の Name だけを使う。`stream/` と `tools/` のスクリプトにこれらが入っていないことを、`npm run check` の試験(`stream/stream-safety.test.ts`)で確かめている。
