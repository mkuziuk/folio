#!/bin/sh
# Only remove a root-owned archive installation and shortcuts that still point to it.
set -eu
PATH=/usr/bin:/bin
export PATH
umask 022
target=/opt/folio-reader
launcher=/usr/local/bin/folio-reader
desktop=/usr/local/share/applications/folio-reader.desktop
fail() { printf '%s\n' "$1" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail 'Use sudo to remove a system installation.'
[ "$#" = 0 ] || fail 'Usage: uninstall.sh'
[ ! -L "$target" ] && [ -f "$target/.folio-install" ] &&
    [ "$(stat -c '%u:%a' "$target")" = 0:755 ] &&
    [ "$(stat -c '%u:%a' "$target/.folio-install")" = 0:644 ] &&
    [ "$(cat "$target/.folio-install")" = app.folio.reader ] ||
    fail 'No Folio archive installation found.'
if [ "$(readlink "$launcher" || true)" = "$target/Folio" ]; then rm -- "$launcher"; fi
if [ "$(readlink "$desktop" || true)" = "$target/folio-reader.desktop" ]; then rm -- "$desktop"; fi
rm -rf -- "$target"
echo 'Removed the Folio application. Personal libraries are unchanged.'
