#!/bin/bash
# Response times of this checkout's server, on a throwaway server and world (never the running ones).
# usage: scripts/bench/run.sh explore|steady [label]      env: PLAYERS (steady, default 20), PORT (default 8391)
# Compare two versions by running it in two checkouts, alternately, on a quiet machine (the load is printed).
set -u
cd "$(dirname "$0")/../.."
KIND=${1:-explore}
LABEL=${2:-$KIND}
P=${PORT:-8391}
case $KIND in
  explore) WORLD=(WORLD_SIZE=65535) ;;
  steady) WORLD=(WORLD_SIZE=4096 WORLD_PREGEN=1) ;;
  *) echo "explore or steady"; exit 1 ;;
esac
if ss -ltn | grep -q ":$P "; then echo "port $P is in use"; exit 1; fi
D=$(mktemp -d)
env "${WORLD[@]}" PORT="$P" DATA_DIR="$D" AUTH_RATE=100000 REGISTER_PER_HOUR=100000 REGISTER_PER_IP_MINUTE=100000 node --import tsx server/index.ts >"$D/server.log" 2>&1 &
S=$!
trap 'kill $S 2>/dev/null; wait $S 2>/dev/null; echo "server log and data: $D"' EXIT
for _ in $(seq 120); do curl -sf -m 2 "localhost:$P/api/status" >/dev/null && break; sleep 1; done
timeout 400 node "scripts/bench/$KIND.mjs" "$LABEL" "http://localhost:$P" "${PLAYERS:-20}"
echo "load $(cut -d' ' -f1 /proc/loadavg)  server cpu $(ps -o time= -p $S)"
