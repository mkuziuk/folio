#!/usr/bin/env bash
# Only fetch archives. The caller installs them after the running tests exit.
set -euo pipefail
[[ "$RUNNER_ENVIRONMENT" == github-hosted && "$GITHUB_ACTIONS" == true && $EUID -ne 0 ]] || exit 1
packages=(install -y --no-install-recommends --download-only weston)
ubuntu_sources=/etc/apt/sources.list.d/ubuntu.sources
if [[ ! -f "$ubuntu_sources" ]]; then ubuntu_sources=/etc/apt/sources.list; fi
if [[ "$RUNNER_ARCH" != X64 ]] || ! grep -qs 'azure\.archive\.ubuntu\.com/' "$ubuntu_sources"; then
  exec sudo apt-get "${packages[@]}"
fi

# The Azure mirror sometimes takes longer than the entire restart job. Only
# interrupt downloads, never dpkg. Keep the runner's suites and signing keys.
if sudo timeout -k 10s 90s apt-get "${packages[@]}"; then exit 0; fi
echo 'Retrying the Weston download from the main Ubuntu archive.'
fallback=$(mktemp --suffix=".${ubuntu_sources##*.}")
trap 'rm -f -- "$fallback"' EXIT
sed -E 's|https?://azure\.archive\.ubuntu\.com/|https://archive.ubuntu.com/|g' "$ubuntu_sources" > "$fallback"
apt=(sudo timeout -k 10s 180s apt-get -o "Dir::Etc::sourcelist=$fallback"
  -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=false)
"${apt[@]}" update --error-on=any -qq
"${apt[@]}" "${packages[@]}"
