#!/usr/bin/env bash
# Save the YouTube stream key on this machine (not in the repository) and start streaming
set -euo pipefail
cd "$(dirname "$0")"
file="${HOME}/.config/rivalines-stream.env"
read -rsp "YouTube のストリーム キーを貼り付けて Enter(画面には表示されません): " key
echo
if [ -z "$key" ]; then
  echo "何も入力されませんでした" >&2
  exit 1
fi
mkdir -p "$(dirname "$file")"
(umask 077 && printf 'YOUTUBE_STREAM_KEY=%s\n' "$key" >"$file")
echo "保存しました。配信を開始します"
export RENDER_GID="$(getent group render | cut -d: -f3)"
export VIDEO_GID="$(getent group video | cut -d: -f3)"
docker compose up -d --build --force-recreate
echo "止めるときは: docker stop rivalines-stream"
