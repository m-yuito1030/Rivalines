#!/usr/bin/env bash
# The test container, always under its own project name and never the stream's: ./test.sh build | up -d | down
cd "$(dirname "$0")" && exec docker compose -p rivalines-stream-test -f compose.yml -f compose.test.yml "$@"
