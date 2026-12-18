#!/bin/bash
# Build the checked-out revision locally. No downloaded Folio app is used.
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin

fail() { printf '%s\n' "$1" >&2; exit 1; }
stage=
case "${1:-}" in
  '') [[ $# = 0 ]] || fail 'Invalid installer option.' ;;
  --replace) [[ $# = 1 ]] || fail "Usage: $0 [--replace]" ;;
  --stage)
    [[ $# = 2 && $2 = /* && -d $2 && ! -L $2 && ! -e $2/Folio.app && ! -e $2/install-folio ]] ||
      fail 'Expected an empty, private update folder.'
    stage=$2 ;;
  *) fail "Usage: $0 [--replace]" ;;
esac
[[ $(uname -s) = Darwin ]] || fail 'This installer is for macOS.'
[[ $EUID -ne 0 ]] || fail 'Run this as your normal user, without sudo.'
if [[ $# = 0 && ( -e "$HOME/Applications/Folio.app" || ( ${FOLIO_INSTALL_USER_ONLY:-0} != 1 && -e /Applications/Folio.app ) ) ]]; then
  fail "Folio is already installed. To update, quit Folio and run \"$0\" --replace"
fi

version=$(sw_vers -productVersion)
IFS=. read -r major minor _ <<<"$version"
(( major > 13 || (major == 13 && minor >= 5) )) || fail 'The build tools require macOS 13.5 or later.'
xcode-select -p >/dev/null 2>&1 && xcrun --find swiftc >/dev/null 2>&1 ||
  fail 'Install Apple’s Command Line Tools with xcode-select --install, then try again.'
repo=$(cd "$(dirname "$0")/.." && pwd -P)
[[ -e "$repo/.git" ]] || fail 'Run this script from a Git clone of Folio. See docs/install.md.'

# Prefer the native architecture even if Terminal is running under Rosetta.
if [[ $(sysctl -in hw.optional.arm64) = 1 ]]; then
  cpu=arm64
  checksum=6de622de10ad1bd66a25d6d5d9cef09aafc9b9985a79e83dfa0d52f0c93be406
elif [[ $(uname -m) = x86_64 ]]; then
  cpu=x64
  checksum=4cb7bb2d4757f21159359588d340a77df31c6055af4948e0891de910474f7f06
else
  fail 'Folio supports Apple silicon and Intel Macs.'
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/folio-build.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
trap 'exit 1' HUP INT TERM
mkdir "$work/source" "$work/node"
# Avoid running npm ci in the original checkout or including stale build output.
git -C "$repo" archive HEAD | tar -xf - -C "$work/source"
cd "$work"
node_version=v26.15.0
echo "Downloading a temporary copy of Node.js $node_version for $cpu..."
curl -q --fail --silent --show-error --location --retry 2 --connect-timeout 20 \
  --proto '=https' --proto-redir '=https' -o node.tar.gz \
  "https://nodejs.org/dist/$node_version/node-$node_version-darwin-$cpu.tar.gz"
printf '%s  node.tar.gz\n' "$checksum" | shasum -a 256 -c - ||
  fail 'Node.js checksum mismatch. Stopping before extraction.'
tar -xzf node.tar.gz --strip-components=1 -C node
export PATH="$work/node/bin:$PATH"
unset ELECTRON_RUN_AS_NODE
[[ $(node -p 'process.arch') = "$cpu" ]] || fail 'Unexpected Node.js architecture.'

cd source
folio_version=$(node -p 'require("./package.json").version')
echo "Building Folio $folio_version on this Mac..."
npm ci --include=dev --include=optional --no-fund --no-audit
if [[ -n $stage ]]; then
  npm run package
  ditto release/.mac.noindex/Folio.app "$stage/Folio.app"
  codesign --verify --deep --strict "$stage/Folio.app"
  swiftc scripts/install-mac.swift -o "$stage/install-folio"
else
  npm run install:mac -- "$@"
fi
