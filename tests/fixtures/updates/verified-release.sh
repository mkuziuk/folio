#!/usr/bin/env bash
set -euo pipefail
tag="v$(node -p 'require("./package.json").version')"
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
gh release download "$tag" -R mkuziuk/rillo -D release/next -p "Rillo-$RUNNER_OS-$1*"
for file in release/next/Rillo-*; do
  gh attestation verify "$file" -R mkuziuk/rillo --source-ref "refs/tags/$tag" \
    --source-digest "$GITHUB_SHA" --signer-workflow mkuziuk/rillo/.github/workflows/release.yml
done
