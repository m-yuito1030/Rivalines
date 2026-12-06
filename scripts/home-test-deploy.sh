#!/bin/sh
# Put the latest develop (or any commit) into the TEST WORLD of the verification environment at home. The main world is not touched.
# Usage: scripts/home-test-deploy.sh [commit or branch]    (default: origin/develop)
# Run it right after a pull request has been merged into develop.
# HOME_DIR is the folder the home environment runs from (default: ~/projects/simulator-multi-rel).
set -eu
HOME_DIR=${HOME_DIR:-$HOME/projects/simulator-multi-rel}
cd "$HOME_DIR"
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
docker compose -p "$PROJECT" up -d --no-deps server-next web
echo "テストワールド: $NEXT_VERSION / メインワールド: $LIVE_VERSION(変更なし)"
