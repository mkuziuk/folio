#!/usr/bin/env bash
# The hosted X server has no package manager UI or file manager. Register
# a test desktop entry to observe what xdg-open delivers, then let APT use it.
set -euo pipefail
[[ "$RUNNER_ENVIRONMENT" == github-hosted && $EUID -ne 0 ]]
sudo apt-get update -qq
sudo apt-get install -y --no-install-recommends xvfb xauth fonts-liberation desktop-file-utils shared-mime-info xdg-utils
desktop=$(mktemp -d "$RUNNER_TEMP/rillo-xdg-XXXXXXXX")
export XDG_DATA_HOME="$desktop/data" XDG_CONFIG_HOME="$desktop/config"
export RILLO_TEST_OPEN="$desktop/opened"
mkdir -p "$XDG_DATA_HOME/applications" "$XDG_CONFIG_HOME"
cat > "$desktop/receive" <<'HANDLER'
#!/bin/sh
printf '%s\n' "$1" >> "$RILLO_TEST_OPEN"
HANDLER
chmod 700 "$desktop/receive"
mime=$(xdg-mime query filetype release/files/*.deb)
echo "DEB file type $mime"
test -n "$mime"
cat > "$XDG_DATA_HOME/applications/rillo-test.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Rillo test installer
Exec=$desktop/receive %f
MimeType=$mime;inode/directory;
NoDisplay=true
DESKTOP
update-desktop-database "$XDG_DATA_HOME/applications"
xdg-mime default rillo-test.desktop "$mime" inode/directory
test "$(xdg-mime query default "$mime")" = rillo-test.desktop
xvfb-run -a -s '-noreset -screen 0 1600x1200x24' node tests/fixtures/updates/desktop.mjs "$1"
