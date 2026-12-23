#!/usr/bin/env bash
set -euo pipefail
trap 'echo "Linux install test failed at line $LINENO: $BASH_COMMAND" >&2' ERR

[[ "$RUNNER_ENVIRONMENT" == github-hosted && "$GITHUB_ACTIONS" == true && $EUID -ne 0 ]] || exit 1
sudo apt-get update -qq
sudo apt-get install -y --no-install-recommends xvfb xauth x11-utils fonts-liberation desktop-file-utils ./release/files/*.deb
desktop-file-validate /usr/share/applications/app.rillo.reader.desktop
grep -Fxq 'Name=Rillo' /usr/share/applications/app.rillo.reader.desktop
grep -Fxq 'Icon=app.rillo.reader' /usr/share/applications/app.rillo.reader.desktop
grep -Fxq 'StartupWMClass=app.rillo.reader' /usr/share/applications/app.rillo.reader.desktop
for size in 16 24 32 48 64 128 256 512; do
  test -s "/usr/share/icons/hicolor/${size}x${size}/apps/app.rillo.reader.png"
done
cmp dist/Rillo.png /usr/share/icons/hicolor/512x512/apps/app.rillo.reader.png
cmp dist/Rillo.png /opt/rillo/resources/Rillo.png
test "$(stat -c '%a:%u:%g' /opt/rillo/update-deb.sh)" = 755:0:0
test "$(readlink -f /usr/bin/rillo-reader)" = /opt/rillo/Rillo
test -x /opt/rillo/Rillo
test "$(stat -c '%a:%u:%g' /opt/rillo/chrome-sandbox)" = 4755:0:0
test -z "$(find /opt/rillo -not -type l -perm /022 -print -quit)"
# An authorization dialog can outlive a staged file. Reject a changed file,
# a different version and a replay before APT touches the running installation.
package=( "$PWD"/release/files/Rillo-Linux-*.deb )
version=$(dpkg-query -W -f='${Version}' rillo-reader)
digest=$(sha256sum "${package[0]}" | cut -d' ' -f1)
reject_deb() {
  local result=0
  sudo -n /opt/rillo/update-deb.sh "${package[0]}" "$1" "$2" || result=$?
  test "$result" = 2
  test "$(dpkg-query -W -f='${Status} ${Version}' rillo-reader)" = "install ok installed $version"
  cmp release/Rillo/resources/app.asar /opt/rillo/resources/app.asar
}
reject_deb "$(printf '%064d' 0)" "$version"
reject_deb "$digest" 0.0.0
reject_deb "$digest" "$version"
# A restart can briefly disconnect the last X client. Keep this suite's
# display alive so a new Electron process never races an X server reset.
test_package() {
  RILLO_TEST_APP="$1" RILLO_TEST_X11_ICON=1 xvfb-run -a -s '-noreset -screen 0 1600x1200x24' npm run test:package
}
# Weston pulls in a large media stack. Fetch it during the DEB suite, but
# wait for the suite to pass before APT changes any installed libraries.
test_package /opt/rillo &
deb_tests=$!
fetch_status=0
bash tests/fixtures/fetch-weston.sh || fetch_status=$?
wait "$deb_tests"
if (( fetch_status )); then exit "$fetch_status"; fi
sudo apt-get install -y --no-install-recommends weston
bash tests/fixtures/wayland.sh

# Test the archive independently of the DEB's privileged helper.
portable="$RUNNER_TEMP/Portable app"
mkdir "$portable"
tar --no-same-owner -xzf release/files/*.tar.gz -C "$portable"
cmp "$portable/Rillo/Rillo" /opt/rillo/Rillo
cmp resources/packaging/install-linux.txt "$portable/Rillo/INSTALL.txt"
test ! -u "$portable/Rillo/chrome-sandbox"
sudo apt-get remove -y rillo-reader
test ! -e /opt/rillo/Rillo
test ! -L /usr/bin/rillo-reader
test ! -e /usr/share/applications/app.rillo.reader.desktop
test ! -e /usr/share/icons/hicolor/512x512/apps/app.rillo.reader.png

if unshare --user --map-root-user --pid --fork true 2>/dev/null; then
  test_package "$portable/Rillo"
else
  echo 'This runner restricts unprivileged namespaces. Testing the system install path.'
fi

# Fail closed on a corrupted helper, including when a user extracts over an old folder.
cd "$portable/Rillo"
mv chrome-sandbox original-helper
printf 'invalid\n' > chrome-sandbox
if sudo ./install.sh; then echo 'Damaged archive installed' >&2; exit 1; fi
test ! -e /opt/rillo-reader
mv original-helper chrome-sandbox
mv uninstall.sh original-uninstaller
ln -s original-uninstaller uninstall.sh
if sudo ./install.sh; then echo 'Linked uninstaller accepted' >&2; exit 1; fi
test ! -e /opt/rillo-reader
test ! -L /usr/local/bin/rillo-reader
test ! -L /usr/local/share/applications/app.rillo.reader.desktop
unlink uninstall.sh
mv original-uninstaller uninstall.sh
printf 'Do not install this\n' > personal-notes.txt
sudo ./install.sh
cmp uninstall.sh /opt/rillo-reader/uninstall.sh
test ! -e /opt/rillo-reader/personal-notes.txt
test -s personal-notes.txt
if sudo ./install.sh; then echo 'Existing install overwritten' >&2; exit 1; fi
stat -c '%a:%u:%g %n' chrome-sandbox /opt/rillo-reader{,/Rillo,/chrome-sandbox,/.rillo-install}
ls -l /usr/local/bin/rillo-reader /usr/local/share/applications/app.rillo.reader.desktop
test ! -u chrome-sandbox
test "$(stat -c '%a:%u:%g' /opt/rillo-reader/chrome-sandbox)" = 4755:0:0
test -z "$(find /opt/rillo-reader \( ! -user root -o ! -group root -o -perm /022 \) -print -quit)"
test "$(readlink -f /usr/local/bin/rillo-reader)" = /opt/rillo-reader/Rillo
desktop-file-validate /usr/local/share/applications/app.rillo.reader.desktop
grep -Fxq 'Name=Rillo' /usr/local/share/applications/app.rillo.reader.desktop
grep -Fxq 'StartupWMClass=app.rillo.reader' /usr/local/share/applications/app.rillo.reader.desktop
grep -Fxq 'Icon=/opt/rillo-reader/resources/Rillo.png' /usr/local/share/applications/app.rillo.reader.desktop
cd "$GITHUB_WORKSPACE"
cmp dist/Rillo.png /opt/rillo-reader/resources/Rillo.png
bash tests/fixtures/update-archive.sh
test_package /opt/rillo-reader
sudo /opt/rillo-reader/uninstall.sh
test ! -e /opt/rillo-reader
test ! -L /usr/local/bin/rillo-reader
test ! -L /usr/local/share/applications/app.rillo.reader.desktop
