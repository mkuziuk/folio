#!/usr/bin/env bash
# The reader and its replacement share an isolated display and a temporary library.
set -euo pipefail
[[ "$RUNNER_ENVIRONMENT" == github-hosted && $GITHUB_ACTIONS == true && $EUID -ne 0 ]]
sudo apt-get update -qq
sudo apt-get install -y --no-install-recommends xvfb xauth fonts-liberation
xvfb-run -a -s '-noreset -screen 0 1600x1200x24' node tests/fixtures/updates/desktop.mjs "$1"
