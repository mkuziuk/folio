#!/usr/bin/env bash
# Exercise a real toplevel inside a private, display-less compositor. A file
# existing in the app grid alone does not ensure the dock can match a window.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} = true && ${RUNNER_ENVIRONMENT:-} = github-hosted && $EUID -ne 0 ]] || exit 1
# A nested X11 backend supplies a keyboard seat even on headless Arm runners.
if [[ ${1:-} != --nested ]]; then
  exec xvfb-run -a -s '-noreset -screen 0 1600x1200x24' bash "$0" --nested
fi
work=$(mktemp -d "$RUNNER_TEMP/rillo-wayland-XXXXXXXX")
cleanup() {
  if [[ -n ${compositor:-} ]]; then kill "$compositor" 2>/dev/null || true; wait "$compositor" || true; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
export XDG_RUNTIME_DIR="$work" XDG_SESSION_TYPE=wayland WAYLAND_DISPLAY=wayland-rillo
renderer=--use-pixman
if [[ $(weston --help 2>&1) == *--renderer=* ]]; then renderer=--renderer=pixman; fi
WAYLAND_DEBUG=server weston --backend=x11-backend.so "$renderer" --socket="$WAYLAND_DISPLAY" --no-config --idle-time=0 \
  >"$work/weston.log" 2>&1 &
compositor=$!
for i in {1..100}; do
  [[ -S "$work/$WAYLAND_DISPLAY" ]] && break
  kill -0 "$compositor" 2>/dev/null || break
  sleep .1
done
[[ -S "$work/$WAYLAND_DISPLAY" ]] || { cat "$work/weston.log"; exit 1; }

unset DISPLAY RILLO_TEST_HIDDEN
export RILLO_USER_DATA="$work/data" RILLO_CODEX="$work/offline" GDK_BACKEND=wayland
# On software-rendered Arm hosts the first frame can stall while the window
# is hidden. Map the real window on the private compositor before waiting for
# a frame. Playwright's browser log captures client stderr from launch.
if DEBUG=pw:browser WAYLAND_DEBUG=client timeout -k 5s 60s node --input-type=module >"$work/reader.log" 2>&1 <<'JS'
import { _electron as electron } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const reader = await electron.launch({
  executablePath: '/usr/bin/rillo-reader',
  args: ['--ozone-platform=wayland', '--disable-gpu'],
  chromiumSandbox: true,
  timeout: 30000,
})
try {
  const state = await reader.evaluate(async ({ app, BrowserWindow }) => {
    await app.whenReady()
    const window = BrowserWindow.getAllWindows()[0] ?? await new Promise(resolve =>
      app.once('browser-window-created', (_, created) => resolve(created)))
    window.show()
    return { visible: window.isVisible(), bounds: window.getBounds() }
  })
  console.log('Wayland window', state)
  const log = process.env.XDG_RUNTIME_DIR + '/weston.log'
  for (let i = 0; i < 100; i++) {
    if (readFileSync(log, 'utf8').includes('.set_app_id("app.rillo.reader")')) break
    await delay(100)
  }
} finally {
  await reader.close()
}
JS
then
  if grep -F '.set_app_id("app.rillo.reader")' "$work/weston.log"; then exit 0; fi
fi
echo 'The Wayland window did not identify itself with the installed desktop file.' >&2
grep -H -E 'set_app_id|get_toplevel|Wayland window' "$work/weston.log" "$work/reader.log" >&2 || true
tail -15 "$work/weston.log" >&2
grep -vF 'pw:browser' "$work/reader.log" | tail -25 >&2 || true
grep -E 'ERROR|FATAL' "$work/reader.log" | tail -10 >&2 || true
exit 1
