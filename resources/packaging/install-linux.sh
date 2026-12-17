#!/bin/sh
# Optional system install for Linux desktops that restrict user namespaces.
# Only the protected copy of the bundled Chromium helper gets special permissions.
set -eu
PATH=/usr/bin:/bin
export PATH
umask 022
target=/opt/folio-reader
launcher=/usr/local/bin/folio-reader
desktop=/usr/local/share/applications/folio-reader.desktop
fail() { printf '%s\n' "$1" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail 'Use sudo for a system installation. Run the reader as a normal user.'
if [ "${1:-}" = --uninstall ]; then
    [ ! -L "$target" ] && [ -f "$target/.folio-install" ] &&
        [ "$(stat -c '%u:%a' "$target")" = 0:755 ] &&
        [ "$(stat -c '%u:%a' "$target/.folio-install")" = 0:644 ] &&
        [ "$(cat "$target/.folio-install")" = app.folio.reader ] ||
        fail 'No Folio archive installation found.'
    if [ "$(readlink "$launcher" || true)" = "$target/Folio" ]; then rm -- "$launcher"; fi
    if [ "$(readlink "$desktop" || true)" = "$target/folio-reader.desktop" ]; then rm -- "$desktop"; fi
    rm -rf -- "$target"
    echo 'Removed the Folio application. Personal libraries are unchanged.'
    exit 0
fi

[ "$#" = 0 ] || fail 'Usage: install.sh [--uninstall]'
for item in "$target" "$launcher" "$desktop" /opt/folio /usr/bin/folio-reader; do
    if [ -e "$item" ] || [ -L "$item" ]; then
        fail "Existing installation or file at $item. Remove it with its original installer first."
    fi
done

cd -P -- "$(dirname -- "$0")"
mkdir -p /opt /usr/local/bin /usr/local/share/applications
stage=$(mktemp -d /opt/.folio-XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
mkdir "$stage/app"
cp -R --no-preserve=mode,ownership -- . "$stage/app"
cd "$stage/app"
[ -z "$(find . ! -type d ! -type f -print -quit)" ] || fail 'Unexpected file type in the archive.'
[ -s Folio ] && [ -s resources/app.asar ] && [ -s folio-reader.desktop ] || fail 'Incomplete archive.'
printf '%s  chrome-sandbox\n' '@SANDBOX_SHA256@' | sha256sum --check --strict -
# A parent directory may supply default ACLs that take precedence over umask.
printf 'app.folio.reader\n' > .folio-install
chown -R root:root .
find . -type d -exec chmod 0755 {} +
find . -type f -exec chmod 0644 {} +
chmod 0755 Folio chrome_crashpad_handler install.sh
unsafe=$(find . \( ! -user root -o ! -group root -o -perm /022 \) -print -quit)
[ -z "$unsafe" ] || fail "Could not secure $unsafe. Installation stopped."
chmod 4755 chrome-sandbox
mv -T -- "$stage/app" "$target"
ln -sT "$target/Folio" "$launcher"
ln -sT "$target/folio-reader.desktop" "$desktop"
echo 'Installed Folio. Open it from the applications menu or run folio-reader as a normal user.'
