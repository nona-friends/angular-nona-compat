#!/usr/bin/env bash
# Record the exact input to the Nona compiler, including failed or timed-out runs.
set -euo pipefail
case "${1:-}" in
  sdk-probe) receipts=out/sdk-probe/receipts ;;
  21) receipts=out/bitwarden/receipts ;;
  *) exit 2 ;;
esac
mkdir -p "$receipts"
input="out/$1/probe.js"
{
  printf 'commit=%s\n' "$(git rev-parse HEAD)"
  printf 'bundle_bytes=%s\n' "$(stat -c %s "$input")"
  sha256sum "$input"
} | tee "$receipts/compiler-input.txt"

status=0
/usr/bin/time -f 'elapsed_seconds=%e\nmax_rss_kib=%M\nexit=%x' \
  -o "$receipts/compiler-time.txt" bash ci/build-elf.sh "$1" || status=$?
printf 'build_exit=%s\n' "$status" | tee "$receipts/compiler-exit.txt"
cat "$receipts/compiler-time.txt"
exit "$status"
