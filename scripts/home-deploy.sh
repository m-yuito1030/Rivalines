#!/bin/sh
# Put the latest develop-v2 (or any commit or tag) into the main world of the verification environment at home.
# New versions are checked there before they go to the public server (docs/ENVIRONMENTS.md).
# Usage: scripts/home-deploy.sh [commit, branch or tag]    (default: origin/develop-v2)
# HOME_DIR is the folder the home environment runs from (default: ~/projects/simulator-multi-rel). It is left on the version that was put in.
set -eu
HOME_DIR=${HOME_DIR:-$HOME/projects/simulator-multi-rel}
PORT=${GATEWAY_PORT:-8092}
export PROJECT=${PROJECT:-simulator-multi}
cd "$HOME_DIR"
# One at a time: two runs at once fight over the same containers (and the same folder).
# A second run waits here, and only then looks up the commit, so the last one to finish always puts in the newest
exec 9>"${LOCK:-/tmp/rivalines-home-deploy.lock}"
flock -n 9 || { echo "ほかの配置が終わるのを待っています"; flock -w 1200 9 || { echo "20分待っても、ほかの配置が終わりません" >&2; exit 1; }; }
git fetch -q --tags origin
SHA=$(git rev-parse --verify "${1:-origin/develop-v2}^{commit}")
[ -z "$(git status --porcelain)" ] || { echo "$HOME_DIR に未コミットの変更があります。先に片づけてください" >&2; exit 1; }
git checkout -q --detach "$SHA"
LIVE_VERSION=$(git describe --tags --always)
# The signature of the build (the pages compare it to reload themselves, docs/design/v3/K-app-shell.md 2.2)
BUILD_COMMIT=$(git rev-parse --short=7 HEAD)
export LIVE_VERSION BUILD_COMMIT
dc() { docker compose -p "$PROJECT" "$@"; }
# Build first: the world only stops for the restart itself
dc build
# A backup of the world that runs now. Skipped when there is none yet, or when it is so new that it has never been saved
if docker inspect "$PROJECT-server" >/dev/null 2>&1; then
  if [ "$(docker exec "$PROJECT-server" sh -c 'test -e /data/world.sav || echo none' 2>/dev/null)" = none ]; then
    echo "まだ保存されていない新しいワールドなので、控えは取りません"
  else
    CONTAINER="$PROJECT-server" BACKUP_DIR="$HOME_DIR/backups" BACKUP_NAME="live-before-$LIVE_VERSION-$(date +%Y%m%d-%H%M%S)" bash scripts/backup.sh
  fi
fi
# --remove-orphans: also removes containers that are no longer in the compose file (their data volumes stay)
dc up -d --remove-orphans
n=0
until curl -sf -m 5 "http://localhost:$PORT/live/api/status" | grep -qF "\"version\":\"$LIVE_VERSION\""; do
  n=$((n + 1))
  if [ $n -ge 60 ]; then
    echo "失敗: メインワールドが $LIVE_VERSION で動いていません" >&2
    dc ps -a >&2
    dc logs --tail 20 server >&2
    exit 1
  fi
  sleep 2
done
# The game's page must carry the signature of this commit (an open page compares itself with it)
curl -sf -m 5 "http://localhost:$PORT/live/build.json" | grep -qF "+$BUILD_COMMIT\"" || { echo "失敗: /live/build.json に $BUILD_COMMIT が入っていません" >&2; exit 1; }
echo "自宅のメインワールド: $LIVE_VERSION(応答と build.json を確認しました)"
