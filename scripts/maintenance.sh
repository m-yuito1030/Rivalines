#!/usr/bin/env bash
# Daily maintenance of the public server (VPS): maintenance page on -> stop the worlds -> back up -> update the code -> update the OS
# -> reboot if the OS asks for it -> start -> check -> maintenance page off at the end of the window. Run as root (scripts/install-maintenance.sh).
#
#   maintenance.sh run     the whole maintenance (started by the systemd timer)
#   maintenance.sh finish  the second half; also runs at boot when a maintenance was in progress
#   maintenance.sh on|off  only switch the maintenance page
#
# Code: the test world follows origin/develop. The main world follows the newest release tag (v*), and never moves backwards.
# Environment: REPO, WINDOW_MINUTES (30), STATE_DIR, BACKUP_DIR, SKIP_OS=1 (leave the OS alone, for trials)
set -Eeuo pipefail

REPO=${REPO:-$(cd "$(dirname "$0")/.." && pwd)}
LIVE_SRC=$(dirname "$REPO")/rivalines-live
STATE_DIR=${STATE_DIR:-/var/lib/rivalines-maintenance}
STATE=$STATE_DIR/state
FLAG=$REPO/deploy/maintenance-state/on
WINDOW_MINUTES=${WINDOW_MINUTES:-30}
BACKUP_DIR=${BACKUP_DIR:-$STATE_DIR/backups}
OWNER=$(stat -c %U "$REPO")

log() { echo "[maintenance] $(date '+%F %T') $*"; }
# git runs as the owner of the folder (as root it refuses the folder, and would leave root-owned files)
g() { if [ "$(id -un)" = "$OWNER" ]; then git "$@"; else runuser -u "$OWNER" -- git "$@"; fi; }

# Keep using the same compose files, project and profile as the running site (e.g. with docker-compose.proxy.yml)
detect_compose() {
  local label='{{index .Config.Labels "com.docker.compose.project"}}|{{index .Config.Labels "com.docker.compose.project.config_files"}}'
  local info files f list
  info=$(docker inspect -f "$label" rivalines-web) || { log "rivalines-web がありません。先にサーバーを起動してください"; return 1; }
  PROJECT=${info%%|*}
  files=${info#*|}
  COMPOSE=(docker compose --project-directory "$REPO" -p "$PROJECT")
  IFS=',' read -ra list <<<"$files"
  for f in "${list[@]}"; do COMPOSE+=(-f "$f"); done
  # A site that was recreated without docker-compose.proxy.yml and then joined the proxy's network by hand records the wrong files,
  # and the next recreate would drop it from that network (the proxy would answer 502). If it is on that network now, add the file back.
  local pn=${PROXY_NETWORK:-$(sed -n 's/^PROXY_NETWORK=//p' "$REPO/.env" 2>/dev/null | tail -1)}
  pn=${pn:-trailpin_default}
  if [ -f "$REPO/docker-compose.proxy.yml" ] && [[ "$files" != *docker-compose.proxy.yml* ]] \
    && docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' rivalines-web | grep -qw -- "$pn"; then
    log "rivalines-web は $pn につながっているので、docker-compose.proxy.yml を足します"
    COMPOSE+=(-f "$REPO/docker-compose.proxy.yml")
  fi
  if docker inspect rivalines-caddy >/dev/null 2>&1; then COMPOSE+=(--profile https); fi
}

dc() {
  LIVE_SRC=$LIVE_SRC \
    LIVE_VERSION=$(g -C "$LIVE_SRC" describe --tags --always 2>/dev/null || echo dev) \
    NEXT_VERSION=$(g -C "$REPO" describe --tags --always 2>/dev/null || echo dev) \
    "${COMPOSE[@]}" "$@"
}

# A value from a world's /api/status, asked from inside the container (the entrance answers 503 during maintenance)
status_of() { # service key
  dc exec -T "$1" node -e "fetch('http://127.0.0.1:8091/api/status').then(r=>r.json()).then(s=>console.log(s['$2'])).catch(()=>process.exit(1))" 2>/dev/null
}

# Both worlds answer, and neither the main world nor its accounts were replaced by fresh ones (nobody can sign up or leave during the maintenance)
healthy() {
  local tick accounts _
  for _ in $(seq 60); do
    if tick=$(status_of server tick) && status_of server-next tick >/dev/null; then
      if [ "$tick" -lt "${LIVE_TICK:-0}" ]; then
        log "メインワールドの時間が巻き戻っています($tick < $LIVE_TICK)"
        return 1
      fi
      accounts=$(status_of server accounts) || accounts=0
      [ "$accounts" -ge "${LIVE_ACCOUNTS:-0}" ] && return 0
      log "アカウントが減っています($accounts < $LIVE_ACCOUNTS)"
      return 1
    fi
    sleep 5
  done
  return 1
}

save_state() {
  mkdir -p "$STATE_DIR"
  printf 'END=%q\nPREV_NEXT=%q\nPREV_LIVE=%q\nLIVE_TICK=%q\nLIVE_ACCOUNTS=%q\n' "$END" "$PREV_NEXT" "$PREV_LIVE" "$LIVE_TICK" "$LIVE_ACCOUNTS" >"$STATE"
}

checkout() { # next-ref live-ref
  g -C "$REPO" checkout --quiet "$1" && g -C "$LIVE_SRC" checkout --quiet --detach "$2"
}

update_code() {
  g -C "$REPO" fetch --quiet --tags --prune origin
  g -C "$REPO" checkout --quiet develop
  g -C "$REPO" merge --quiet --ff-only origin/develop
  local tags tag
  tags=$(g -C "$REPO" tag --list 'v[0-9]*' --sort=-v:refname)
  tag=${tags%%$'\n'*}
  if [ -n "$tag" ] && g -C "$REPO" merge-base --is-ancestor "$PREV_LIVE" "$tag"; then
    g -C "$LIVE_SRC" checkout --quiet --detach "$tag"
    log "メインワールド: $tag"
  else
    log "メインワールドは変えません(今の版を含むリリースのタグがありません。最新のタグ: ${tag:-なし})"
  fi
  log "テストワールド: develop $(g -C "$REPO" rev-parse --short HEAD)"
}

update_os() {
  [ "${SKIP_OS:-0}" = 1 ] && return 0
  export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
  local opt=(-o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)
  # A failed OS update must not keep the game closed: report it and go on
  { apt-get "${opt[@]}" update && apt-get "${opt[@]}" -y upgrade --with-new-pkgs; } || log "OS の更新に失敗しました(次の回にやり直します)"
}

# Something failed before the reboot: go back to the previous code and open again
abort() {
  trap - ERR
  log "失敗しました。前の版に戻して再開します"
  # Rebuild too: some images may already hold the new code
  { checkout "$PREV_NEXT" "$PREV_LIVE" && dc build; } || true
  finish
  exit 1
}

run() {
  [ -e "$STATE" ] && { log "前のメンテナンスが終わっていません: $STATE"; exit 1; }
  detect_compose
  [ -d "$LIVE_SRC" ] || { log "本稼働のコードがありません: $LIVE_SRC(scripts/install-maintenance.sh を実行してください)"; exit 1; }
  [ -z "$(g -C "$REPO" status --porcelain --untracked-files=no)" ] || { log "手元で変更されたファイルがあるので、中止します"; exit 1; }
  # v2 keeps its accounts in a database; develop is v1 and cannot read it. Updating to it would replace the running v2 with v1
  g -C "$REPO" fetch --quiet origin
  if [ -f "$REPO/server/accountStore.ts" ] && ! g -C "$REPO" cat-file -e origin/develop:server/accountStore.ts 2>/dev/null; then
    log "このコードは v2 ですが、develop は v1 なので、中止します(docs/DEPLOY_VPS.md の 5c)"
    exit 1
  fi
  END=$(($(date +%s) + WINDOW_MINUTES * 60))
  PREV_NEXT=$(g -C "$REPO" rev-parse HEAD)
  PREV_LIVE=$(g -C "$LIVE_SRC" rev-parse HEAD)
  LIVE_TICK=$(status_of server tick) || { log "メインワールドが応答しないので、中止します"; exit 1; }
  LIVE_ACCOUNTS=$(status_of server accounts) || { log "メインワールドが応答しないので、中止します"; exit 1; }
  save_state
  trap abort ERR
  log "開始(終了予定 $(date -d "@$END" '+%H:%M'))"
  touch "$FLAG"
  # Stopping saves the worlds; the backup is then taken from data that no longer changes
  dc stop server server-next
  BACKUP_DIR=$BACKUP_DIR bash "$REPO/scripts/backup.sh"
  update_code
  dc build
  update_os
  trap - ERR
  if [ "${SKIP_OS:-0}" != 1 ] && [ -e /var/run/reboot-required ]; then
    log "再起動します"
    systemctl reboot
    return 0
  fi
  finish
}

finish() {
  [ -e "$STATE" ] || return 0
  # shellcheck disable=SC1090
  . "$STATE"
  local _ left
  for _ in $(seq 60); do docker info >/dev/null 2>&1 && break; sleep 5; done
  detect_compose
  touch "$FLAG"
  if ! { dc up -d && healthy; }; then
    log "新しい版が正しく動きません。前の版に戻します"
    if ! { checkout "$PREV_NEXT" "$PREV_LIVE" && dc up -d --build && healthy; }; then
      log "戻しても動きません。メンテナンスの表示のままにします。控え: $BACKUP_DIR"
      rm -f "$STATE"
      return 1
    fi
  fi
  left=$((END - $(date +%s)))
  if [ "$left" -gt 0 ]; then log "確認できました。あと${left}秒で公開します"; sleep "$left"; fi
  rm -f "$FLAG" "$STATE"
  docker image prune -f >/dev/null || true
  log "終了"
}

# All in functions and one final line: the update replaces this very file while it runs
main() {
  case "${1:-}" in
    run) run ;;
    finish) finish ;;
    on) touch "$FLAG" ;;
    off) rm -f "$FLAG" ;;
    *) echo "usage: $0 run|finish|on|off" >&2; exit 1 ;;
  esac
}
main "$@"; exit
