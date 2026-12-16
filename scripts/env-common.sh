#!/bin/sh
# Shared part of the operation scripts for production (live) and the next version (next). Not run directly (sourced with . from other scripts).
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/.." && pwd)
# The folder that holds the production code (next to this repository). The release tag is checked out there with git worktree
LIVE_SRC=${LIVE_SRC:-$REPO/../rivalines-live}
PROJECT=${PROJECT:-simulator-multi}
export LIVE_SRC PROJECT

dc() { (cd "$REPO" && docker compose -p "$PROJECT" "$@"); }

versions() {
  # The next version is develop: git describe would count from an old tag (the release tags sit on main), so show the package version and the commit
  NEXT_VERSION=v$(sed -n 's/.*"version": "\(.*\)".*/\1/p' "$REPO/package.json" | head -1)+$(git -C "$REPO" rev-parse --short HEAD 2>/dev/null || echo dev)
  [ -z "$(git -C "$REPO" status --porcelain --untracked-files=no 2>/dev/null)" ] || NEXT_VERSION=$NEXT_VERSION-dirty
  LIVE_VERSION=dev
  [ -d "$LIVE_SRC" ] && LIVE_VERSION=$(git -C "$LIVE_SRC" describe --tags --always 2>/dev/null || echo dev)
  export NEXT_VERSION LIVE_VERSION
}

need_live_src() {
  [ -d "$LIVE_SRC" ] || { echo "本稼働のコードがありません: $LIVE_SRC" >&2; echo "先に scripts/live-checkout.sh <タグ> を実行してください(例: scripts/live-checkout.sh v0.1.0)" >&2; exit 1; }
}
