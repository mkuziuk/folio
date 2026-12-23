#!/bin/sh
# Only remove a root-owned archive installation and shortcuts that still point to it.
set -eu
PATH=/usr/bin:/bin
export PATH
umask 022
target=/opt/rillo-reader
launcher=/usr/local/bin/rillo-reader
desktop=/usr/local/share/applications/app.rillo.reader.desktop
fail() { printf '%s\n' "$1" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail 'Use sudo to remove a system installation.'
[ "$#" = 0 ] || fail 'Usage: uninstall.sh'
[ ! -L "$target" ] && [ -f "$target/.rillo-install" ] &&
    [ "$(stat -c '%u:%a' "$target")" = 0:755 ] &&
    [ "$(stat -c '%u:%a' "$target/.rillo-install")" = 0:644 ] &&
    [ "$(cat "$target/.rillo-install")" = app.rillo.reader ] ||
    fail 'No Rillo archive installation found.'
if [ "$(readlink "$launcher" || true)" = "$target/Rillo" ]; then rm -- "$launcher"; fi
if [ "$(readlink "$desktop" || true)" = "$target/app.rillo.reader.desktop" ]; then rm -- "$desktop"; fi
rm -rf -- "$target"
echo 'Removed the Rillo application. Personal libraries are unchanged.'
