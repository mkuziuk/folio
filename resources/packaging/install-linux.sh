#!/bin/sh
# Optional system install for Linux desktops that restrict user namespaces.
# Only the protected copy of the bundled Chromium helper gets special permissions.
set -eu
PATH=/usr/bin:/bin
export PATH
umask 022
target=/opt/rillo-reader
launcher=/usr/local/bin/rillo-reader
desktop=/usr/local/share/applications/app.rillo.reader.desktop
fail() { printf '%s\n' "$1" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail 'Use sudo for a system installation. Run the reader as a normal user.'
[ "$#" = 0 ] || fail 'Usage: install.sh'
for item in "$target" "$launcher" "$desktop" /opt/rillo /usr/bin/rillo-reader; do
    if [ -e "$item" ] || [ -L "$item" ]; then
        fail "Existing installation or file at $item. Remove it with its original installer first."
    fi
done

cd -P -- "$(dirname -- "$0")"
mkdir -p /opt /usr/local/bin /usr/local/share/applications
stage=$(mktemp -d /opt/.rillo-XXXXXXXX)
made_launcher=no
made_desktop=no
cleanup() {
    # A successful rename removes the staging directory's app entry.
    if [ -d "$stage/app" ]; then
        if [ "$made_launcher" = yes ] && [ "$(readlink "$launcher" || true)" = "$target/Rillo" ]; then
            rm -- "$launcher"
        fi
        if [ "$made_desktop" = yes ] && [ "$(readlink "$desktop" || true)" = "$target/app.rillo.reader.desktop" ]; then
            rm -- "$desktop"
        fi
    fi
    rm -rf -- "$stage"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
mkdir "$stage/app"
# Copy only the files shipped in this build. Extra files beside the application
# may belong to the person installing it and must never be published under /opt.
cat > "$stage/checksums" <<'RILLO_FILES'
@RILLO_FILES@
RILLO_FILES
while IFS= read -r line; do
    file=${line#*  }
    [ -f "$file" ] && [ ! -L "$file" ] || fail "Missing or unexpected file: $file"
    install -D -m 0644 -- "$file" "$stage/app/$file"
done < "$stage/checksums"
cd "$stage/app"
sha256sum --check --strict --quiet "$stage/checksums"
# A parent directory may supply default ACLs that take precedence over umask.
printf 'app.rillo.reader\n' > .rillo-install
chown -R root:root .
find . -type d -exec chmod 0755 {} +
find . -type f -exec chmod 0644 {} +
chmod 0755 Rillo chrome_crashpad_handler uninstall.sh update.py
unsafe=$(find . \( ! -user root -o ! -group root -o -perm /022 \) -print -quit)
[ -z "$unsafe" ] || fail "Could not secure $unsafe. Installation stopped."
chmod 4755 chrome-sandbox
ln -sT "$target/Rillo" "$launcher"
made_launcher=yes
ln -sT "$target/app.rillo.reader.desktop" "$desktop"
made_desktop=yes
mv -nT -- "$stage/app" "$target"
[ ! -d "$stage/app" ] || fail "Destination changed during installation."
echo 'Installed Rillo. Open it from the applications menu or run rillo-reader as a normal user.'
