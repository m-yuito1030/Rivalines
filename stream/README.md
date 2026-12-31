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

## 調子が悪いとき
```sh
docker logs --tail 50 rivalines-stream
```

## 配信せずに試す
```sh
docker compose build
docker compose run --rm -e TEST_FILE=/tmp/out/test.mp4 -e SITE=http://192.168.1.200:8092/next/ -v /tmp/stream-test:/tmp/out stream
```
