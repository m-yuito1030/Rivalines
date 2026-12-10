#!/usr/bin/env bash
# Show the watch page on a virtual screen and send it to YouTube. Exits if any part stops, so that docker restarts the whole thing
set -euo pipefail

SITE="${SITE:-https://rivalines.com/live/}"
SIZE="${SIZE:-1280x720}"
FPS="${FPS:-30}"
BITRATE="${BITRATE:-3000k}"
# Where the video goes. TEST_FILE writes a short recording instead (no key needed)
TEST_FILE="${TEST_FILE:-}"
if [ -z "$TEST_FILE" ] && [ -z "${YOUTUBE_STREAM_KEY:-}" ]; then
  echo "YOUTUBE_STREAM_KEY がありません。stream/set-key.sh で設定してください" >&2
  sleep 60
  exit 1
fi

# Wait until the server has the watch page (it may be down for maintenance)
until curl -fsS -m 10 "${SITE}api/status" 2>/dev/null | grep -q '"watch":true'; do
  echo "観戦ページの準備を待っています: ${SITE}"
  sleep 30
done

export DISPLAY=:99
rm -f /tmp/.X99-lock
Xvfb :99 -screen 0 "${SIZE}x24" -nolisten tcp &
sleep 2

chromium --no-sandbox --kiosk --user-data-dir=/tmp/profile --no-first-run --noerrdialogs --disable-infobars \
  --window-position=0,0 --window-size="${SIZE/x/,}" --hide-scrollbars \
  --ignore-gpu-blocklist --use-angle="${ANGLE:-gl-egl}" --lang=ja --disable-features=Translate \
  --disable-background-timer-throttling --disable-renderer-backgrounding \
  "${SITE}watch.html?stream=1&lang=ja" >/tmp/chromium.log 2>&1 &
sleep 10

if [ -n "$TEST_FILE" ]; then
  out=(-t "${TEST_SECONDS:-20}" -y "$TEST_FILE")
else
  out=(-f flv "rtmps://a.rtmps.youtube.com/live2/${YOUTUBE_STREAM_KEY}")
fi

# YouTube needs a sound track, so a silent one is added. The video is compressed by the graphics chip (VAAPI).
# The key is masked in the log
ffmpeg -hide_banner -loglevel warning -nostats \
  -vaapi_device /dev/dri/renderD128 \
  -thread_queue_size 512 -f x11grab -draw_mouse 0 -framerate "$FPS" -video_size "$SIZE" -i :99 \
  -f lavfi -i anullsrc=channel_layout=stereo:sample_rate=44100 \
  -vf format=nv12,hwupload -c:v h264_vaapi -b:v "$BITRATE" -maxrate "$BITRATE" -bufsize 6000k -g $((FPS * 2)) \
  -c:a aac -b:a 128k \
  "${out[@]}" 2>&1 | sed -u "s|${YOUTUBE_STREAM_KEY:-no-key}|****|g" &

# Whichever stops first (screen, browser or encoder) ends the container
wait -n
