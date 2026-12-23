#!/usr/bin/env bash
# Exercise a real toplevel inside a private, display-less compositor. A file
# existing in the app grid alone does not ensure the dock can match a window.
set -euo pipefail
[[ "$RUNNER_ENVIRONMENT" = github-hosted && $EUID -ne 0 ]]
work=$(mktemp -d "$RUNNER_TEMP/rillo-wayland-XXXXXXXX")
cleanup() {
  if [[ -n ${reader:-} ]]; then kill "$reader" 2>/dev/null || true; wait "$reader" || true; fi
  if [[ -n ${compositor:-} ]]; then kill "$compositor" 2>/dev/null || true; wait "$compositor" || true; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
unset DISPLAY
export XDG_RUNTIME_DIR="$work" XDG_SESSION_TYPE=wayland WAYLAND_DISPLAY=wayland-rillo
weston --backend=headless-backend.so --socket="$WAYLAND_DISPLAY" --no-config --idle-time=0 \
  >"$work/weston.log" 2>&1 &
compositor=$!
for i in {1..100}; do
  [[ -S "$work/$WAYLAND_DISPLAY" ]] && break
  kill -0 "$compositor" 2>/dev/null || break
  sleep .1
done
[[ -S "$work/$WAYLAND_DISPLAY" ]] || { cat "$work/weston.log"; exit 1; }

RILLO_USER_DATA="$work/data" RILLO_CODEX="$work/offline" WAYLAND_DEBUG=client \
  /usr/bin/rillo-reader --ozone-platform=wayland --disable-gpu >"$work/reader.log" 2>&1 &
reader=$!
for i in {1..300}; do
  if grep -Fq '.set_app_id("app.rillo.reader")' "$work/reader.log"; then
    grep -F '.set_app_id(' "$work/reader.log"
    exit 0
  fi
  kill -0 "$reader" 2>/dev/null || break
  sleep .1
done
echo 'The Wayland window did not identify itself with the installed desktop file.' >&2
grep -E 'set_app_id|ERROR|FATAL' "$work/reader.log" | tail -25 >&2 || true
exit 1
