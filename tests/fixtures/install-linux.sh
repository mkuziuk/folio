#!/usr/bin/env bash
set -euo pipefail
trap 'echo "Linux install test failed at line $LINENO: $BASH_COMMAND" >&2' ERR

[[ "$RUNNER_ENVIRONMENT" == github-hosted && $EUID -ne 0 ]]
sudo apt-get update -qq
sudo apt-get install -y --no-install-recommends xvfb xauth fonts-liberation desktop-file-utils ./release/files/*.deb
desktop-file-validate /usr/share/applications/folio-reader.desktop
grep -Fxq 'Name=Rillo' /usr/share/applications/folio-reader.desktop
grep -Fxq 'Icon=folio-reader' /usr/share/applications/folio-reader.desktop
cmp dist/Rillo.png /usr/share/icons/hicolor/512x512/apps/folio-reader.png
cmp dist/Rillo.png /opt/folio/resources/Rillo.png
test "$(readlink -f /usr/bin/folio-reader)" = /opt/folio/Folio
test -x /opt/folio/Folio
test "$(stat -c '%a:%u:%g' /opt/folio/chrome-sandbox)" = 4755:0:0
test -z "$(find /opt/folio -not -type l -perm /022 -print -quit)"
# A restart can briefly disconnect the last X client. Keep this suite's
# display alive so a new Electron process never races an X server reset.
test_package() {
  FOLIO_TEST_APP="$1" xvfb-run -a -s '-noreset -screen 0 1600x1200x24' npm run test:package
}
test_package /opt/folio

# Test the archive independently of the DEB's privileged helper.
portable="$RUNNER_TEMP/Portable app"
mkdir "$portable"
tar --no-same-owner -xzf release/files/*.tar.gz -C "$portable"
cmp "$portable/Folio/Folio" /opt/folio/Folio
cmp resources/packaging/install-linux.txt "$portable/Folio/INSTALL.txt"
test ! -u "$portable/Folio/chrome-sandbox"
sudo apt-get remove -y folio-reader
test ! -e /opt/folio/Folio
test ! -L /usr/bin/folio-reader

if unshare --user --map-root-user --pid --fork true 2>/dev/null; then
  test_package "$portable/Folio"
else
  echo 'This runner restricts unprivileged namespaces. Testing the system install path.'
fi

# Fail closed on a corrupted helper, including when a user extracts over an old folder.
cd "$portable/Folio"
mv chrome-sandbox original-helper
printf 'invalid\n' > chrome-sandbox
if sudo ./install.sh; then echo 'Damaged archive installed' >&2; exit 1; fi
test ! -e /opt/folio-reader
mv original-helper chrome-sandbox
mv uninstall.sh original-uninstaller
ln -s original-uninstaller uninstall.sh
if sudo ./install.sh; then echo 'Linked uninstaller accepted' >&2; exit 1; fi
test ! -e /opt/folio-reader
test ! -L /usr/local/bin/folio-reader
test ! -L /usr/local/share/applications/folio-reader.desktop
unlink uninstall.sh
mv original-uninstaller uninstall.sh
printf 'Do not install this\n' > personal-notes.txt
sudo ./install.sh
cmp uninstall.sh /opt/folio-reader/uninstall.sh
test ! -e /opt/folio-reader/personal-notes.txt
test -s personal-notes.txt
if sudo ./install.sh; then echo 'Existing install overwritten' >&2; exit 1; fi
stat -c '%a:%u:%g %n' chrome-sandbox /opt/folio-reader{,/Folio,/chrome-sandbox,/.folio-install}
ls -l /usr/local/bin/folio-reader /usr/local/share/applications/folio-reader.desktop
test ! -u chrome-sandbox
test "$(stat -c '%a:%u:%g' /opt/folio-reader/chrome-sandbox)" = 4755:0:0
test -z "$(find /opt/folio-reader \( ! -user root -o ! -group root -o -perm /022 \) -print -quit)"
test "$(readlink -f /usr/local/bin/folio-reader)" = /opt/folio-reader/Folio
desktop-file-validate /usr/local/share/applications/folio-reader.desktop
grep -Fxq 'Name=Rillo' /usr/local/share/applications/folio-reader.desktop
grep -Fxq 'Icon=/opt/folio-reader/resources/Rillo.png' /usr/local/share/applications/folio-reader.desktop
cd "$GITHUB_WORKSPACE"
cmp dist/Rillo.png /opt/folio-reader/resources/Rillo.png
test_package /opt/folio-reader
sudo /opt/folio-reader/uninstall.sh
test ! -e /opt/folio-reader
test ! -L /usr/local/bin/folio-reader
test ! -L /usr/local/share/applications/folio-reader.desktop
