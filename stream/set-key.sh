#!/usr/bin/env bash
# Save a stream key on this machine (not in the repository) and (re)start streaming.
# Usage: ./set-key.sh youtube   or   ./set-key.sh twitch
set -euo pipefail
cd "$(dirname "$0")"
case "${1:-}" in
  youtube) name=YOUTUBE_STREAM_KEY; label=YouTube ;;
  twitch) name=TWITCH_STREAM_KEY; label=Twitch ;;
  *)
    echo "使い方: ./set-key.sh youtube   または   ./set-key.sh twitch" >&2
    exit 1
    ;;
esac
file="${HOME}/.config/rivalines-stream.env"
read -rsp "${label} のストリーム キーを貼り付けて Enter(画面には表示されません): " key
echo
if [ -z "$key" ]; then
  echo "何も入力されませんでした" >&2
  exit 1
fi
mkdir -p "$(dirname "$file")"
# Keep the other service's key; replace only this one
tmp="$(umask 077 && mktemp)"
{ grep -v "^${name}=" "$file" 2>/dev/null || true; printf '%s=%s\n' "$name" "$key"; } >"$tmp"
chmod 600 "$tmp"
mv "$tmp" "$file"
echo "保存しました。配信を(再)開始します"
export RENDER_GID="$(getent group render | cut -d: -f3)"
export VIDEO_GID="$(getent group video | cut -d: -f3)"
docker compose up -d --build --force-recreate
echo "設定済み: $(cut -d= -f1 "$file" | tr '\n' ' ')"
echo "止めるときは: docker stop rivalines-stream"
