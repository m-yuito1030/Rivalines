#!/usr/bin/env bash
# Show the watch page on a virtual screen and send it to YouTube and/or Twitch. Exits if any part stops, so that docker restarts the whole thing
set -euo pipefail

SITE="${SITE:-https://rivalines.com/live/}"
SIZE="${SIZE:-1280x720}"
FPS="${FPS:-30}"
BITRATE="${BITRATE:-3000k}"
# Where the video goes. TEST_FILE writes a short recording instead (no key needed)
TEST_FILE="${TEST_FILE:-}"
YT="${YOUTUBE_STREAM_KEY:-}"
TW="${TWITCH_STREAM_KEY:-}"
# 1: the graphics chip turns the captured picture into the video's colour format (the CPU did it before). 0: the way before
VAAPI_SCALE="${VAAPI_SCALE:-1}"
# How the browser draws. Xvfb has no graphics chip, so it draws in software; asking for that from the start saves a failed try
ANGLE="${ANGLE:-swiftshader}"
# Seconds to wait for the map before the video starts anyway
MAP_WAIT="${MAP_WAIT:-60}"
# Working files (the tests point this elsewhere)
RUN_DIR="${RUN_DIR:-/tmp}"
FRAME="$RUN_DIR/frame.raw"
# Why the watchers below ended the container (oom, flat or still), for the log
STOP="$RUN_DIR/stream-stop"
rm -f "$STOP"
# The container's memory counters, and how often to look at them
CG="${CGROUP_DIR:-/sys/fs/cgroup}"
PROC="${PROC_DIR:-/proc}"
OOM_EVERY="${OOM_EVERY:-5}"
if [ -z "$TEST_FILE" ] && [ -z "$YT" ] && [ -z "$TW" ]; then
  echo "ストリーム キーがありません。stream/set-key.sh で設定してください" >&2
  sleep 60
  exit 1
fi

# Wait until the server has the watch page (it may be down for maintenance)
until curl -fsS -m 10 "${SITE}api/status" 2>/dev/null | grep -q '"watch":true'; do
  echo "観戦ページの準備を待っています: ${SITE}"
  sleep 30
done

# How many times a process in this container has been ended for going over the memory limit
# Prints nothing when the file cannot be read
oom_kills() {
  awk '$1 == "oom_kill" { print $2 }' "$CG/memory.events" 2>/dev/null || :
}
oom_start=$(oom_kills)
[ -n "$oom_start" ] || echo "メモリの上限の回数が読めないので、上限の見張りは使えません"

# "pid name" for every process started by this script, at any depth, from the Name and PPid in each status file.
# The process doing the looking (and what it starts) is left out
descendants() {
  awk -v root="$$" -v self="$BASHPID" 'BEGIN {
    for (i = 1; i < ARGC; i++) {
      f = ARGV[i]; name = ""; pp = ""; zombie = 0
      while ((getline line < f) > 0) {
        if (line ~ /^Name:/) name = substr(line, 7)
        else if (line ~ /^State:[ \t]*Z/) zombie = 1
        else if (line ~ /^PPid:/) { pp = substr(line, 7) + 0; break }
      }
      close(f)
      # One that has ended but not been collected (its parent is gone, and this script is the first process) holds nothing
      if (pp == "" || zombie) continue
      n = split(f, parts, "/"); pid = parts[n - 1]
      parent[pid] = pp; names[pid] = name
    }
    for (pid in parent) {
      p = pid
      while (p in parent && p != root && p != self) p = parent[p]
      if (p == root && pid != root && pid != self) print pid, names[pid]
    }
  }' "$PROC"/[0-9]*/status
}

# On the way out: a signal to the parts this script started and to everything they started in turn (the browser and
# the sound start their own; listed first, as they would lose their parent), then up to 5 seconds for all of them to end,
# and a forced end for whatever is still there
stop_all() {
  trap - EXIT
  local pid name left
  left=$(descendants)
  for pid in ${xvfb_pid-} ${pulse_pid-} ${chrome_pid-} ${enc_pid-} ${picture_pid-} ${memory_pid-}; do
    kill -TERM "$pid" 2>/dev/null || :
  done
  while read -r pid name; do
    [ -n "$pid" ] && kill -TERM "$pid" 2>/dev/null || :
  done <<<"$left"
  for _ in $(seq 10); do
    left=$(descendants)
    [ -z "$left" ] && return
    sleep 0.5
  done
  # Looked at again just before, so that only what is still this script's is ended
  while read -r pid name; do
    [ -n "$pid" ] || continue
    echo "終わらないので強制終了します: ${name} (${pid})"
    kill -KILL "$pid" 2>/dev/null || :
  done <<<"$(descendants)"
}
trap stop_all EXIT

export DISPLAY=:99
rm -f "$RUN_DIR/.X99-lock"
Xvfb :99 -screen 0 "${SIZE}x24" -nolisten tcp &
xvfb_pid=$!
sleep 2

# A sound card that exists only in software: the browser plays the game's music into it, and ffmpeg records it from there
export XDG_RUNTIME_DIR="$RUN_DIR/run"
rm -rf "$XDG_RUNTIME_DIR"
mkdir -m 700 "$XDG_RUNTIME_DIR"
pulseaudio -n --daemonize=no --exit-idle-time=-1 \
  -L module-native-protocol-unix -L "module-null-sink sink_name=stream rate=44100" 2>/dev/null & # it complains about the missing system bus
pulse_pid=$!
for _ in $(seq 40); do pactl info >/dev/null 2>&1 && break || sleep 0.5; done
pactl info >/dev/null 2>&1 || { echo "音を出す準備ができませんでした。起動し直します" >&2; exit 1; }

# Start from an empty profile every time: with one left over from before a restart, the page fix is not applied
rm -rf "$RUN_DIR/profile"
gl=(--use-angle="$ANGLE")
# Chromium draws WebGL in SwiftShader only when told so
[ "$ANGLE" = swiftshader ] && gl+=(--enable-unsafe-swiftshader)
chromium --no-sandbox --kiosk --user-data-dir="$RUN_DIR/profile" --no-first-run --noerrdialogs --disable-infobars \
  --window-position=0,0 --window-size="${SIZE/x/,}" --hide-scrollbars \
  --ignore-gpu-blocklist "${gl[@]}" --lang=ja \
  --disable-features=DisableLoadExtensionCommandLineSwitch --load-extension=/opt/page-fix \
  --autoplay-policy=no-user-gesture-required \
  --disable-background-timer-throttling --disable-renderer-backgrounding \
  "${SITE}watch.html?stream=1&lang=ja" >"$RUN_DIR/chromium.log" 2>&1 &
chrome_pid=$!

# Takes one grey picture of the screen and prints how far apart its brightest and darkest points are, and a checksum of it.
# Read it with $(look), not from a process substitution: wait -n at the end would also return when one of those ends
look() {
  local sum range
  ffmpeg -v error -y -f x11grab -draw_mouse 0 -video_size "$SIZE" -i :99 -frames:v 1 -vf format=gray -f rawvideo "$FRAME" 2>/dev/null || : >"$FRAME"
  sum=$(md5sum <"$FRAME")
  range=$(od -An -v -tu1 -w97 "$FRAME" | awk '{ if (NR == 1 || $1 < lo) lo = $1; if ($1 > hi) hi = $1 } END { print hi - lo }')
  echo "$range ${sum%% *}"
}

# The video starts once the map shows, so that the loading page and "connecting to the server" are not sent after a restart:
# the picture is not one flat colour and has changed 3 times in a row. If it does not show in time, the video starts anyway,
# unless the screen is still one flat colour: then nothing is sent and the container starts again.
# wait -n at the end does not see a part that stopped before it, so the parts are checked here
waited=0 moved=0 last="" range=0
while [ "$moved" -lt 3 ]; do
  for part in "Xvfb $xvfb_pid" "PulseAudio $pulse_pid" "Chromium $chrome_pid"; do
    if ! kill -0 "${part#* }" 2>/dev/null; then
      echo "${part% *} が終わったので、起動し直します"
      exit 1
    fi
  done
  if [ "$waited" -ge "$MAP_WAIT" ]; then
    if [ "$range" -lt 10 ]; then
      echo "${MAP_WAIT}秒待っても画面が一色のままなので、配信を始めずに起動し直します"
      exit 1
    fi
    echo "${MAP_WAIT}秒待っても地図が映らないので、このまま配信を始めます"
    break
  fi
  sleep 1
  waited=$((waited + 1))
  read -r range sum <<<"$(look)"
  if [ "$range" -ge 10 ] && [ "$sum" != "$last" ]; then moved=$((moved + 1)); else moved=0; fi
  last=$sum
done
[ "$moved" -ge 3 ] && echo "地図が映ったので、配信を始めます(${waited}秒待ちました)"

if [ -n "$TEST_FILE" ]; then
  out=(-t "${TEST_SECONDS:-20}" -y "$TEST_FILE")
else
  # One picture to every destination. With two or more, onfail=ignore keeps the others going when one service drops;
  # with one, a failure ends ffmpeg so that docker restarts the whole thing
  dest=()
  of="f=flv"
  [ -n "$YT" ] && [ -n "$TW" ] && of="f=flv:onfail=ignore"
  [ -n "$YT" ] && dest+=("[$of]rtmps://a.rtmps.youtube.com/live2/${YT}")
  [ -n "$TW" ] && dest+=("[$of]rtmp://live.twitch.tv/app/${TW}")
  tee=$(IFS='|'; echo "${dest[*]}")
  out=(-map 0:v -map 1:a -f tee "$tee")
fi
mask="s|no-key|****|g"
[ -n "$YT" ] && mask="$mask;s|${YT}|****|g"
[ -n "$TW" ] && mask="$mask;s|${TW}|****|g"

# The sound is the page's music (silence while it plays none). No filter that looks far ahead (such as loudnorm) belongs here:
# the picture would wait for it and drop to a few frames a second. The video is compressed by the graphics chip (VAAPI).
# The key is masked in the log. $1 is the video filter; $2, if given, is a file that gets a copy of the log
encode() {
  ffmpeg -hide_banner -loglevel warning -nostats \
    -vaapi_device /dev/dri/renderD128 \
    -thread_queue_size 512 -f x11grab -draw_mouse 0 -framerate "$FPS" -video_size "$SIZE" -i :99 \
    -thread_queue_size 512 -f pulse -ac 2 -ar 44100 -i stream.monitor \
    -vf "$1" -c:v h264_vaapi -b:v "$BITRATE" -maxrate "$BITRATE" -bufsize 6000k -g $((FPS * 2)) \
    -af aresample=async=1000 -c:a aac -b:a 160k \
    "${out[@]}" 2>&1 | sed -u "$mask" | tee "${2:-/dev/null}"
}
# The colour change on the graphics chip may not work on every chip or driver. If ffmpeg fails within 10 seconds of starting
# with it and says the failure was in the filter or VAAPI, start again the way before (the CPU changes the colours).
# Other failures (such as a service not answering) do not switch, so that the heavier way does not stay on for days
run_encoder() {
  if [ "$VAAPI_SCALE" = 1 ]; then
    local start=$SECONDS rc=0
    encode format=bgr0,hwupload,scale_vaapi=format=nv12 "$RUN_DIR/encode.log" || rc=$?
    if [ "$rc" -eq 0 ] || [ $((SECONDS - start)) -gt 10 ] ||
      ! grep -qE 'scale_vaapi|hwupload|vaapi|VAAPI' "$RUN_DIR/encode.log"; then
      return "$rc"
    fi
    echo "グラフィックスで色を変える方法では始められませんでした(終了コード ${rc})。今までの方法で起動し直します"
  fi
  encode format=nv12,hwupload
}
run_encoder &
enc_pid=$!

# The browser can fail to open the page (a busy machine right after a boot) or stop drawing, and the video then goes on showing nothing.
# Ends when the picture has been one flat colour for 2 minutes, or has not changed at all for 5 (the clock on it always moves)
CHECK_EVERY="${CHECK_EVERY:-30}"
watch_picture() {
  local flat=0 still=0 last="" sum range
  sleep "$CHECK_EVERY"
  while sleep "$CHECK_EVERY"; do
    read -r range sum <<<"$(look)"
    if [ "$range" -lt 10 ]; then flat=$((flat + 1)); else flat=0; fi
    if [ "$sum" = "$last" ]; then still=$((still + 1)); else still=0; fi
    last=$sum
    if [ "$flat" -ge 4 ] || [ "$still" -ge 10 ]; then
      if [ "$flat" -ge 4 ]; then echo flat >"$STOP"; else echo still >"$STOP"; fi
      echo "画面が映っていないか、止まっているので、起動し直します"
      return
    fi
  done
}
watch_picture &
picture_pid=$!

# Over the memory limit, the kernel ends the biggest process in the container: most likely one of the browser's helpers,
# not the browser itself, so nothing above would notice until the picture check (minutes of a broken picture).
# The kernel's count is read every few seconds instead, and the container starts again as soon as it goes up
watch_memory() {
  local now
  while sleep "$OOM_EVERY"; do
    now=$(oom_kills)
    # A read that fails is skipped
    [ -n "$now" ] || continue
    if [ "$now" -gt "$oom_start" ]; then
      echo oom >"$STOP"
      echo "メモリの上限に達して、プロセスが終わらされました(${oom_start} → ${now} 回)。起動し直します"
      return
    fi
  done
}
if [ -n "$oom_start" ]; then
  watch_memory &
  memory_pid=$!
fi

# Whichever stops first (screen, browser, encoder or the checks above) ends the container
rc=0
wait -n || rc=$?
if [ -s "$STOP" ]; then
  echo "止まった理由: $(cat "$STOP")"
  rc=1
fi
exit "$rc"
