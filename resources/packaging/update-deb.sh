#!/bin/sh
# Runs only after the desktop authorizes this installed helper via polkit.
# Verify a private snapshot again after the prompt, then let APT check dependencies.
set -eu
PATH=/usr/bin:/bin
export PATH
umask 077
[ "$(id -u)" = 0 ] && [ "$#" = 3 ] || exit 1
case "$1" in /*/Rillo-Linux-x64.deb|/*/Rillo-Linux-arm64.deb) ;; *) exit 1 ;; esac
case "$2" in *[!0-9a-f]*) exit 1 ;; esac
[ "${#2}" = 64 ] && [ -f "$1" ] && [ ! -L "$1" ] || exit 1
stage=$(mktemp -d /var/tmp/rillo-package-XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
trap 'exit 1' HUP INT TERM
package="$stage/rillo.deb"
# Read as the requesting user. Limit the private copy to the updater's 768 MiB cap.
uid=${PKEXEC_UID:-${SUDO_UID:-}}
case "$uid" in ''|*[!0-9]*|0) exit 1 ;; esac
setpriv --reuid="$uid" --regid="$(id -g "$uid")" --clear-groups \
  head -c 805306369 -- "$1" >"$package"
[ "$(stat -c %s "$package")" -le 805306368 ] || exit 2
printf '%s  %s\n' "$2" "$package" | sha256sum --check --strict --quiet - || exit 2
[ "$(dpkg-deb -f "$package" Package)" = rillo-reader ] || exit 2
[ "$(dpkg-deb -f "$package" Architecture)" = "$(dpkg --print-architecture)" ] || exit 2
version=$(dpkg-deb -f "$package" Version)
[ "$version" = "$3" ] || exit 2
installed=$(dpkg-query -W -f='${Version}' rillo-reader)
dpkg --compare-versions "$version" gt "$installed" || exit 2
# The unprivileged APT worker can read the verified package. Only root can change it.
chmod 0711 "$stage"
chmod 0644 "$package"
umask 022
export DEBIAN_FRONTEND=noninteractive
apt-get -qq -y --no-install-recommends --no-remove install "$package" >/dev/null
[ "$(dpkg-query -W -f='${Status} ${Version}' rillo-reader)" = "install ok installed $version" ]
