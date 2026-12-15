#!/usr/bin/env bash
# Set up the daily maintenance on the public server. Run once on the VPS, in the repository, with the site already running:
#   sudo bash scripts/install-maintenance.sh
# Default time: every day 02:00 (Japan time), 30 minutes. Another time: sudo SCHEDULE='*-*-* 06:00:00 Asia/Tokyo' bash scripts/install-maintenance.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "sudo で実行してください" >&2; exit 1; }
REPO=$(cd "$(dirname "$0")/.." && pwd)
OWNER=$(stat -c %U "$REPO")
LIVE_SRC=$(dirname "$REPO")/rivalines-live
SCHEDULE=${SCHEDULE:-*-*-* 02:00:00 Asia/Tokyo}
systemd-analyze calendar "$SCHEDULE" >/dev/null
g() { runuser -u "$OWNER" -- git -C "$REPO" "$@"; }

[ "$(g branch --show-current)" = develop ] || { echo "develop ブランチにしてから実行してください(git switch develop && git pull)" >&2; exit 1; }
# The main world gets its own copy of the code, so that updating develop (the test world) does not change it
if [ ! -d "$LIVE_SRC" ]; then
  # Start at the version the main world is running now: give it as LIVE_REF if the folder has been updated since the last start
  g worktree add --detach "$LIVE_SRC" "${LIVE_REF:-HEAD}"
fi
# So that a manual "docker compose up" also builds the main world from its own copy
grep -q '^LIVE_SRC=' "$REPO/.env" || printf '\n# The code of the main world (see docs/DEPLOY_VPS.md)\nLIVE_SRC=%s\n' "$LIVE_SRC" >>"$REPO/.env"

cat >/etc/systemd/system/rivalines-maintenance.service <<EOF
[Unit]
Description=Rivalines daily maintenance
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/bin/env bash "$REPO/scripts/maintenance.sh" run
TimeoutStartSec=infinity
EOF
cat >/etc/systemd/system/rivalines-maintenance-finish.service <<EOF
[Unit]
Description=Rivalines maintenance, after the reboot
After=docker.service network-online.target
Wants=network-online.target
ConditionPathExists=/var/lib/rivalines-maintenance/state

[Service]
Type=oneshot
ExecStart=/usr/bin/env bash "$REPO/scripts/maintenance.sh" finish
TimeoutStartSec=infinity

[Install]
WantedBy=multi-user.target
EOF
cat >/etc/systemd/system/rivalines-maintenance.timer <<EOF
[Unit]
Description=Rivalines daily maintenance

[Timer]
OnCalendar=$SCHEDULE

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable rivalines-maintenance-finish.service
systemctl enable --now rivalines-maintenance.timer
systemctl list-timers rivalines-maintenance.timer --no-pager
echo "設定しました。続けて、いつもの起動コマンド(docker compose ... up -d --build)で入口を作り直してください(メンテナンスの表示に必要です)"
