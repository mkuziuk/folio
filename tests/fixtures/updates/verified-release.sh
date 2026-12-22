#!/usr/bin/env bash
# Folio's updater cannot accept the new repository identity. Verify the signed
# release against this exact checkout before testing the manual installation.
set -euo pipefail
tag="v$(node -p 'require("./package.json").version')"
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
gh release download "$tag" -R mkuziuk/rillo -D release/next -p "Folio-$RUNNER_OS-$1*"
for file in release/next/Folio-*; do
  gh attestation verify "$file" -R mkuziuk/rillo --source-ref "refs/tags/$tag" \
    --source-digest "$GITHUB_SHA" --signer-workflow mkuziuk/rillo/.github/workflows/release.yml
done
