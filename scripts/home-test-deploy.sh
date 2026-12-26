#!/bin/sh
# Put the latest develop (or any commit) into the TEST WORLD of the verification environment at home. The main world is not touched.
# Usage: scripts/home-test-deploy.sh [commit or branch]    (default: origin/develop)
# Run it right after a pull request has been merged into develop.
# HOME_DIR is the folder the home environment runs from (default: ~/projects/simulator-multi-rel).
set -eu
HOME_DIR=${HOME_DIR:-$HOME/projects/simulator-multi-rel}
cd "$HOME_DIR"
# One at a time: two runs at once fight over the same containers (and the same folder), and the test world can end up stopped.
# A second run waits here, and only then looks up the commit, so the last one to finish always puts in the newest
LOCK=${LOCK:-/tmp/rivalines-home-test-deploy.lock}
exec 9>"$LOCK"
flock -n 9 || { echo "ほかの配置が終わるのを待っています"; flock -w 1200 9 || { echo "20分待っても、ほかの配置が終わりません" >&2; exit 1; }; }
git fetch -q origin
SHA=$(git rev-parse --verify "${1:-origin/develop}^{commit}")
BACK=$(git branch --show-current)
[ -n "$BACK" ] || BACK=main
[ -z "$(git status --porcelain)" ] || { echo "$HOME_DIR に未コミットの変更があります。先に片づけてください" >&2; exit 1; }
trap 'git checkout -q "$BACK"' EXIT
git checkout -q --detach "$SHA"
export PROJECT=simulator-multi
export LIVE_SRC=${LIVE_SRC:-$HOME_DIR/../rivalines-live}
# The main world keeps the version it runs now (its client and server must match)
LIVE_VERSION=$(docker inspect simulator-multi-server --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^APP_VERSION=//p')
[ -n "$LIVE_VERSION" ] || { echo "メインワールドの版が分かりません(起動していますか)" >&2; exit 1; }
NEXT_VERSION=$(git describe --tags --always)
export LIVE_VERSION NEXT_VERSION
docker compose -p "$PROJECT" build server-next web
# --no-deps: the main world's server is not restarted (the entrance, web, is, for a few seconds)
up() { docker compose -p "$PROJECT" up -d --no-deps server-next web; }
STATUS_URL=${STATUS_URL:-http://localhost:8092/next/api/status}
# Whether the test world answers, through the entrance, with the version that was just put in (waits up to 2 minutes)
answers() {
  n=0
  while [ $n -lt 60 ]; do
    curl -sf -m 5 "$STATUS_URL" | grep -qF "\"version\":\"$NEXT_VERSION\"" && return 0
    n=$((n + 1))
    sleep 2
  done
  return 1
}
# A second try clears up a container that was left half-made (created but never started)
if ! up || ! answers; then
  echo "テストワールドが応答しません。もう一度起動します" >&2
  up || true
  answers || {
    echo "失敗: テストワールドが $NEXT_VERSION で動いていません" >&2
    docker compose -p "$PROJECT" ps -a server-next web >&2
    docker compose -p "$PROJECT" logs --tail 20 server-next >&2
    exit 1
  }
fi
echo "テストワールド: $NEXT_VERSION(応答を確認しました) / メインワールド: $LIVE_VERSION(変更なし)"
