#!/usr/bin/env bash
set -euo pipefail

node --input-type=module -e 'import { disposableMac } from "./tests/fixtures/disposable-mac.ts"; if (!disposableMac("package")) throw Error("Expected a disposable Mac release runner")'
[[ ! -e /Applications/Rillo.app && ! -L /Applications/Rillo.app ]] || exit 1
[[ ! -e "$HOME/Library/Application Support/Rillo Reader" ]] || exit 1
export RILLO_INSTALL_USER_ONLY=1
mount="$RUNNER_TEMP/RilloMount"
copy="$RUNNER_TEMP/Installed Apps/Rillo.app"
download="$RUNNER_TEMP/Browser download"
blocked="$download/release/.mac.noindex/Rillo.app"
installed="$HOME/Applications/Rillo.app"
[[ ! -e "$installed" && ! -L "$installed" ]] || exit 1
mkdir -p "$mount" "$RUNNER_TEMP/Installed Apps" "$download/release/.mac.noindex"

copy_from_disk() (
  hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$mount" "$1"
  trap 'hdiutil detach "$mount"' EXIT
  test "$(readlink "$mount/Applications")" = /Applications
  cmp resources/packaging/install-mac.txt "$mount/Install Rillo.txt"
  codesign --verify --deep --strict "$mount/Rillo.app"
  local info="$mount/Rillo.app/Contents/Info.plist"
  test "$(plutil -extract CFBundleDisplayName raw "$info")" = Rillo
  test "$(plutil -extract CFBundleIdentifier raw "$info")" = app.rillo.reader
  cmp dist/Rillo.icns "$mount/Rillo.app/Contents/Resources/$(plutil -extract CFBundleIconFile raw "$info")"
  test "$(lipo -archs "$mount/Rillo.app/Contents/MacOS/Rillo")" = arm64
  ditto "$mount/Rillo.app" "$2"
  codesign --verify --deep --strict "$2"
)

# Functional tests and download policy checks need separate copies.
copy_from_disk release/files/*.dmg "$copy"
RILLO_TEST_APP="$copy" npm run test:package

# Model a browser download without modifying the release image. The mounted
# volume carries quarantine over to the copied app. Never clear that attribute.
ditto release/files/*.dmg "$download/Rillo.dmg"
marker=$(printf '0083;%08x;RilloInstallTest;%s' "$(date +%s)" "$(uuidgen)")
xattr -w com.apple.quarantine "$marker" "$download/Rillo.dmg"
copy_from_disk "$download/Rillo.dmg" "$blocked"
xattr -p com.apple.quarantine "$blocked"
cmp "$blocked/Contents/Resources/app.asar" "$copy/Contents/Resources/app.asar"
signature=$(codesign -dv "$blocked" 2>&1)
if grep -Fxq 'Signature=adhoc' <<< "$signature"; then
  echo '::notice::This Mac download lacks notarization. Verify the separate local build path.'
  if ! syspolicy_check distribution "$blocked" > "$download/policy.log" 2>&1; then
    cat "$download/policy.log"
    grep -Eq 'Adhoc Signed App|Notary Ticket Missing' "$download/policy.log"
  fi
else
  spctl --assess --type execute --verbose "$blocked"
  syspolicy_check distribution "$blocked"
fi

# Passing a signature check alone must not qualify a downloaded app as a local build.
installer="$PWD/scripts/install-mac.swift"
if (cd "$download" && swift "$installer") > "$download/refusal.log" 2>&1; then
  echo 'Installed a quarantined app as a local build.' >&2
  exit 1
fi
grep -F 'marked this build as quarantined' "$download/refusal.log"
test ! -e "$installed"

swift scripts/install-mac.swift
if swift scripts/install-mac.swift; then
  echo 'A second install should require --replace.' >&2
  exit 1
fi

# Simulate a user who already dragged the blocked copy into ~/Applications.
mv "$installed" "$RUNNER_TEMP/First install.app"
ditto "$blocked" "$installed"
xattr -p com.apple.quarantine "$installed"
if scripts/install-mac.sh; then echo 'Replaced an app without --replace.' >&2; exit 1; fi
scripts/install-mac.sh --replace
codesign --verify --deep --strict "$installed"
cmp "$installed/Contents/Resources/app.asar" "$copy/Contents/Resources/app.asar"
if xattr -p com.apple.quarantine "$installed" 2>/dev/null; then exit 1; fi
xattr -p com.apple.quarantine "$blocked"
swift tests/fixtures/launch-mac.swift
# Editor terminals can set this flag even when the user has not configured it.
ELECTRON_RUN_AS_NODE=1 swift tests/fixtures/launch-mac.swift

# Exercise successful and failed launches with the packaged Electron runtime.
RILLO_TEST_BUNDLE_ID=app.rillo.reader swift tests/fixtures/focus.swift node tests/fixtures/update-mac.mjs

# Require a real automatic upload and no system password prompt.
swiftc tests/fixtures/updates/observe-mac.swift -o "$RUNNER_TEMP/observe"
node tests/fixtures/updates/sync-mac.mjs
