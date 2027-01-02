#!/usr/bin/env bash
# Pack the production world and account data into ~/backups. Backups older than 14 days are deleted (the privacy policy says about two weeks).
# Usage: bash scripts/backup.sh   (run it daily from cron; see docs/DEPLOY_VPS.md)
# Works while the server runs: the databases are copied by SQLite itself. Copying their files as they are gives a broken copy when the server is writing.
# Environment: CONTAINER (rivalines-server), BACKUP_DIR (~/backups), BACKUP_NAME (rivalines-<date>), NEED_DB (0 = a backup without rivalines.db is fine: v2's data)
set -euo pipefail
umask 077
DEST="${BACKUP_DIR:-$HOME/backups}"
mkdir -p "$DEST"
# The backups hold password hashes and the signing key: nobody else on this machine may read them, the older ones included
chmod 700 "$DEST"
find "$DEST" -maxdepth 1 \( -name 'rivalines-*.tar.gz' -o -name 'live-before-*.t*gz' \) ! -perm 600 -exec chmod 600 {} + 2>/dev/null || true
# Old ones go first, so that they also go when the backup below fails. The newest is always kept
NEWEST=$(ls -1t "$DEST"/rivalines-*.tar.gz "$DEST"/live-before-*.t*gz 2>/dev/null | head -1 || true)
find "$DEST" -maxdepth 1 \( -name 'rivalines-*.tar.gz' -o -name 'live-before-*.t*gz' \) -mtime +14 ! -path "${NEWEST:-/none}" -delete
# Ask the server container which volume it keeps /data in: compose prefixes volume names with the project name, so a fixed name would pack an empty volume
CONTAINER="${CONTAINER:-rivalines-server}"
VOLUME=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$CONTAINER")
IMAGE=$(docker inspect -f '{{.Image}}' "$CONTAINER")
# After a rebuild the image a running container was made from can be gone. The one that has its name now will do: it is only used to run node
docker image inspect "$IMAGE" >/dev/null 2>&1 || IMAGE=$(docker inspect -f '{{.Config.Image}}' "$CONTAINER")
[ -n "$VOLUME" ] || { echo "データの置き場が見つかりません: $CONTAINER" >&2; exit 1; }
F="$DEST/${BACKUP_NAME:-rivalines-$(date +%Y%m%d-%H%M%S)}.tar.gz"
trap 'rm -f "$F.part"' EXIT
# The server's own image has the same SQLite as the server. The copy is made inside the container and leaves it only as the finished archive.
# /data is not read-only: SQLite needs its -shm file to read a database that is in use
docker run --rm -i --network none --entrypoint sh -v "$VOLUME":/data "$IMAGE" -c 'umask 077; node --input-type=module - >&2 && tar czf - -C /tmp/copy .' >"$F.part" <<'JS'
import { cpSync, mkdirSync, readdirSync } from 'node:fs';
mkdirSync('/tmp/copy');
// What was put aside by the move to rivalines.db (*.before-merge, *.broken, *.moved) stays out: it is deleted after 14 days anyway
const skip = /\.db(-wal|-shm|-journal)?$|\.(before-merge|broken)(-wal|-shm|-journal)?$|\.moved$|^server\.lock|\.tmp$/;
const files = readdirSync('/data');
for (const f of files) if (!skip.test(f)) cpSync(`/data/${f}`, `/tmp/copy/${f}`, { recursive: true, preserveTimestamps: true });
const dbs = files.filter((f) => f.endsWith('.db'));
if (dbs.length) {
  const { DatabaseSync } = await import('node:sqlite');
  for (const f of dbs) {
    const db = new DatabaseSync(`/data/${f}`);
    db.exec(`PRAGMA busy_timeout = 20000; VACUUM INTO '/tmp/copy/${f}'`);
    db.close();
    const copy = new DatabaseSync(`/tmp/copy/${f}`);
    const r = copy.prepare('PRAGMA integrity_check').get().integrity_check;
    copy.close();
    if (r !== 'ok') throw new Error(`${f}: ${r}`);
  }
}
JS
# A backup without the world is not a backup
LIST=$(tar tzf "$F.part")
grep -q 'world\.sav$' <<<"$LIST" || { echo "世界のデータが入っていません: $F" >&2; exit 1; }
[ "${NEED_DB:-1}" = 0 ] || grep -q 'rivalines\.db$' <<<"$LIST" || { echo "DB(rivalines.db)が入っていません: $F" >&2; exit 1; }
mv "$F.part" "$F"
echo "保存しました: $F"
