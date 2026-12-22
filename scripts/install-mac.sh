#!/bin/bash
# Build the checked-out revision locally. No downloaded Rillo app is used.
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
[[ $(sysctl -in hw.optional.arm64) = 1 ]] || fail 'Rillo for Mac requires Apple silicon.'
[[ $EUID -ne 0 ]] || fail 'Run this as your normal user, without sudo.'
if [[ $# = 0 ]]; then
  for bundle in Rillo.app Folio.app; do
    if [[ -e "$HOME/Applications/$bundle" || ( ${FOLIO_INSTALL_USER_ONLY:-0} != 1 && -e /Applications/$bundle ) ]]; then
      fail "$bundle is already installed. To update, quit the reader and run \"$0\" --replace"
    fi
  done
fi

version=$(sw_vers -productVersion)
IFS=. read -r major minor _ <<<"$version"
(( major > 13 || (major == 13 && minor >= 5) )) || fail 'The build tools require macOS 13.5 or later.'
xcode-select -p >/dev/null 2>&1 && xcrun --find swiftc >/dev/null 2>&1 ||
  fail 'Install Apple’s Command Line Tools with xcode-select --install, then try again.'
repo=$(cd "$(dirname "$0")/.." && pwd -P)
[[ -e "$repo/.git" ]] || fail 'Run this script from a Git clone of Rillo. See docs/install.md.'

# A translated Terminal can run the native, verified Node.js archive.
checksum=6de622de10ad1bd66a25d6d5d9cef09aafc9b9985a79e83dfa0d52f0c93be406

work=$(mktemp -d "${TMPDIR:-/tmp}/folio-build.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
trap 'exit 1' HUP INT TERM
mkdir "$work/source" "$work/node"
# Avoid running npm ci in the original checkout or including stale build output.
git -C "$repo" archive HEAD | tar -xf - -C "$work/source"
cd "$work"
node_version=v26.15.0
echo "Downloading a temporary copy of Node.js $node_version for Apple silicon..."
curl -q --fail --silent --show-error --location --retry 2 --connect-timeout 20 \
  --proto '=https' --proto-redir '=https' -o node.tar.gz \
  "https://nodejs.org/dist/$node_version/node-$node_version-darwin-arm64.tar.gz"
printf '%s  node.tar.gz\n' "$checksum" | shasum -a 256 -c - ||
  fail 'Node.js checksum mismatch. Stopping before extraction.'
tar -xzf node.tar.gz --strip-components=1 -C node
export PATH="$work/node/bin:$PATH"
unset ELECTRON_RUN_AS_NODE
[[ $(node -p 'process.arch') = arm64 ]] || fail 'Unexpected Node.js architecture.'

cd source
folio_version=$(node -p 'require("./package.json").version')
echo "Installing dependencies for Rillo $folio_version..."
npm ci --include=dev --include=optional --no-fund --no-audit
# Electron's first import starts a separate download outside npm's retry
# handling. Keep its bundled checksum verification on every attempt.
echo 'Preparing the Electron runtime...'
for attempt in 1 2 3; do
  if node node_modules/electron/install.js; then break; fi
  [[ $attempt -lt 3 ]] || fail 'Could not download and verify Electron. Check your connection and try again.'
  echo 'Retrying the Electron download...' >&2
  sleep "$((attempt * 2))"
done
echo "Building Rillo $folio_version on this Mac..."
if [[ -n $stage ]]; then
  npm run package
  # Keep the handoff filenames understood by previous releases.
  ditto release/.mac.noindex/Rillo.app "$stage/Folio.app"
  codesign --verify --deep --strict "$stage/Folio.app"
  swiftc -target arm64-apple-macosx13.0 scripts/install-mac.swift -o "$stage/install-folio"
else
  npm run install:mac -- "$@"
fi
