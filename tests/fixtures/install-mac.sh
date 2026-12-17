#!/usr/bin/env bash
set -euo pipefail

[[ "$RUNNER_ENVIRONMENT" == github-hosted ]]
mount="$RUNNER_TEMP/FolioMount"
copy="$RUNNER_TEMP/Installed Apps/Folio.app"
mkdir "$mount" "$RUNNER_TEMP/Installed Apps"
hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$mount" release/files/*.dmg
trap 'hdiutil detach "$mount"' EXIT
test "$(readlink "$mount/Applications")" = /Applications
cmp resources/packaging/install-mac.txt "$mount/Install Folio.txt"
codesign --verify --deep --strict "$mount/Folio.app"
ditto "$mount/Folio.app" "$copy"
hdiutil detach "$mount"
trap - EXIT
codesign --verify --deep --strict "$copy"
codesign -dv --verbose=2 "$copy"
# An ad hoc build is expected to need manual approval on first download.
# A future Developer ID release must also pass Gatekeeper.
if codesign -dv "$copy" 2>&1 | grep -q '^Signature=adhoc'; then
  echo '::notice::Ad hoc macOS build. No Apple notarization or automatic Gatekeeper approval.'
else
  spctl --assess --type execute --verbose "$copy"
fi
FOLIO_TEST_APP="$copy" npm run test:package

# Exercise the separate local build path and launch its unmodified bundle.
swift scripts/install-mac.swift
if swift scripts/install-mac.swift; then
  echo 'A second install should require --replace.' >&2
  exit 1
fi
swift scripts/install-mac.swift --replace
codesign --verify --deep --strict "$HOME/Applications/Folio.app"
cmp "$HOME/Applications/Folio.app/Contents/Resources/app.asar" "$copy/Contents/Resources/app.asar"
swift tests/fixtures/launch-mac.swift
# Editor terminals can set this flag even when the user has not configured it.
ELECTRON_RUN_AS_NODE=1 swift tests/fixtures/launch-mac.swift
