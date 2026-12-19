#!/bin/bash
# Serves the folder, runs tests/page_check.mjs in a headless browser, then cleans up.
# Only one headless browser may run at a time on this machine, and only when memory allows:
#   - waits until `memory_pressure` reports at least 25% free
#   - takes the lock /tmp/takeover-browser.lock (mkdir) and always releases it on exit
# Usage: bash tests/run_page_check.sh [fake|real|real-1000|real-1036|real-1200|real-1280|real-1440]   (nothing = all)
#        bash tests/run_page_check.sh [dark|dark-theme|dark-1000|dark-1036|dark-1280|dark-1440]
#          dark theme: how it is chosen (dark-theme) and one full run per window size, screenshots in tests/screens/dark/
#        bash tests/run_page_check.sh [phone|phone-360|phone-390|phone-412|phone-landscape|tablet|phone-dark]
#          touch screens: one whole visit by taps per screen size, screenshots in tests/screens/phone/
set -u
cd "$(dirname "$0")/.."
source ~/.nvm/nvm.sh >/dev/null 2>&1 || true

LOCK=/tmp/takeover-browser.lock
free_pct() { memory_pressure 2>/dev/null | tail -1 | grep -o '[0-9]\+' | tail -1; }

tries=0
until [ "$(free_pct)" -ge 25 ] 2>/dev/null; do
  tries=$((tries + 1))
  if [ "$tries" -gt "${MEM_TRIES:-20}" ]; then echo "memory still below 25% free; giving up for now"; exit 75; fi
  echo "memory free: $(free_pct)% (need 25%). waiting 30s..."; sleep 30
done

tries=0
until mkdir "$LOCK" 2>/dev/null; do
  tries=$((tries + 1))
  if [ "$tries" -gt 40 ]; then echo "browser lock is still held by someone else; giving up for now"; exit 75; fi
  echo "another browser check is running. waiting 15s..."; sleep 15
done

PORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1 &
SERVER=$!
cleanup() { kill "$SERVER" 2>/dev/null; rmdir "$LOCK" 2>/dev/null; }
trap cleanup EXIT INT TERM
sleep 1

node tests/page_check.mjs "http://127.0.0.1:$PORT" "${1:-}"
