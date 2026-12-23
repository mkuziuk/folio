#!/usr/bin/env bash
# Only run on a disposable runner after the archive's system installer.
set -euo pipefail
[[ "$RUNNER_ENVIRONMENT" == github-hosted && "$GITHUB_ACTIONS" == true && $EUID -ne 0 ]]
target=/opt/rillo-reader
helper=$target/update.py
archive=( "$PWD"/release/files/Rillo-Linux-*.tar.gz )
[[ ${#archive[@]} == 1 && -s "${archive[0]}" ]]
test "$(stat -c '%a:%u:%g' "$helper")" = 755:0:0
before=$(stat -c '%d:%i' "$target")
digest() { sha256sum -- "$1" | cut -d' ' -f1; }
reject() {
  local result=0
  sudo "$helper" "$1" "$2" || result=$?
  if [[ "$result" != "${3:-2}" ]]; then
    echo "Expected an archive validation failure, got exit code $result." >&2
    exit 1
  fi
  test "$before" = "$(stat -c '%d:%i' "$target")"
}

# Verify the private copy and never grant setuid to a replacement supplied by
# the caller, even if its outer digest and embedded file checksums agree.
reject "${archive[0]}" "$(printf '%064d' 0)"
work=$(mktemp -d "$RUNNER_TEMP/rillo-update-XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/Rillo/resources"
(
  cd "$work/Rillo"
  for file in Rillo chrome_crashpad_handler chrome-sandbox update.py uninstall.sh \
      resources/app.asar resources/Rillo.png app.rillo.reader.desktop; do
    printf 'test\n' > "$file"
  done
  {
    echo "cat <<'RILLO_FILES'"
    LC_ALL=C find . -type f -not -name install.sh -printf '%P\n' | LC_ALL=C sort | xargs sha256sum
    echo RILLO_FILES
  } > install.sh
)
tar -czf "$work/changed.tar.gz" -C "$work" Rillo
reject "$work/changed.tar.gz" "$(digest "$work/changed.tar.gz")" 3

# Install twice so a missing helper in the replacement also fails this test.
hash=$(digest "${archive[0]}")
for attempt in 1 2; do
  sudo "$helper" "${archive[0]}" "$hash"
  after=$(stat -c '%d:%i' "$target")
  test "$before" != "$after"
  before=$after
  cmp release/Rillo/resources/app.asar "$target/resources/app.asar"
  test "$(stat -c '%a:%u:%g' "$target/chrome-sandbox")" = 4755:0:0
  test "$(stat -c '%a:%u:%g' "$helper")" = 755:0:0
  test -z "$(find "$target" \( ! -user root -o ! -group root -o -perm /022 \) -print -quit)"
  test -x /usr/local/bin/rillo-reader
  echo "Verified system archive replacement $attempt."
done
