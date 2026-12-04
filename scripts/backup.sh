#!/usr/bin/env bash
# Pack the production world and account data into ~/backups. Backups older than 14 days are deleted.
# Usage: bash scripts/backup.sh   (run it daily from cron; see docs/DEPLOY_VPS.md)
set -euo pipefail
DEST="${BACKUP_DIR:-$HOME/backups}"
mkdir -p "$DEST"
# Ask the server container which volume it keeps /data in: compose prefixes volume names with the project name, so a fixed name would pack an empty volume
CONTAINER="${CONTAINER:-rivalines-server}"
VOLUME=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$CONTAINER")
[ -n "$VOLUME" ] || { echo "データの置き場が見つかりません: $CONTAINER" >&2; exit 1; }
F="$DEST/rivalines-$(date +%Y%m%d-%H%M%S).tar.gz"
docker run --rm -v "$VOLUME":/data:ro -v "$DEST":/out alpine tar czf "/out/$(basename "$F")" -C /data .
# A backup without the world is not a backup
LIST=$(tar tzf "$F")
grep -q 'world\.sav$' <<<"$LIST" || { echo "世界のデータが入っていません: $F" >&2; rm -f "$F"; exit 1; }
find "$DEST" -name 'rivalines-*.tar.gz' -mtime +14 -delete
echo "保存しました: $F"
