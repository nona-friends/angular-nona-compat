#!/usr/bin/env bash
# Record the exact input to the Nona compiler, including failed or timed-out runs.
set -euo pipefail
case "${1:-}" in
  sdk-probe) receipts=out/sdk-probe/receipts ;;
  21) receipts=out/bitwarden/receipts ;;
  *) exit 2 ;;
esac
mkdir -p "$receipts"
stage=input
trap 'printf "stage=%s\nexit=%s\n" "$stage" "$?" > "$receipts/build-result.txt"' EXIT
out="out/$1"
input="$out/probe.js"
{
  printf 'commit=%s\n' "$(git rev-parse HEAD)"
  printf 'head=%s\n' "${PR_HEAD_SHA:-$(git rev-parse HEAD)}"
  printf 'bundle_bytes=%s\n' "$(stat -c %s "$input")"
  sha256sum "$input"
} | tee "$receipts/compiler-input.txt"

command=(bash ci/build-elf.sh "$1")
if [[ -n ${2:-} ]]; then
  # The published self-hosted CLI timed out on the 30 MiB SDK fallback.
  # Run the same release's TypeScript compiler using its pinned build host.
  # Never install or build anything in a user's Nona checkout.
  stage=verify-toolchain
  revision=3a785121c27273241c9b92d2efe42c8dbde96958
  printf 'compiler_revision=%s\nnode=%s\n' "$revision" "$(node -v)" > "$receipts/toolchain.txt"
  test "$(git -C "$2" rev-parse HEAD)" = "$revision"
  test "$(node -v)" = v26.9.0
  stage=archive
  tool=$(mktemp -d "$PWD/out/compiler-v038.XXXXXXXX")
  git -C "$2" archive "$revision" -- src scripts bench/compiler package.json package-lock.json \
    tsconfig.json LICENSE THIRD_PARTY_NOTICES.md | tar -xf - -C "$tool"
  (cd "$tool" && test "$(node -p 'require("./package.json").version')" = 0.38.0)
  stage=install-compiler
  (cd "$tool" && npm ci --ignore-scripts --no-audit --no-fund)
  stage=build-compiler
  (cd "$tool" && npm run build)
  if [[ $1 == sdk-probe ]]; then
    stage=instrument-compiler
    (cd "$tool" && node bench/compiler/instrument.mjs .)
    jq -e '{before:.before.sha256,after:.after.sha256,runtimeSha256,
      changes:[.changes[] | {file,hooks,beforeSha256,afterSha256}]}' \
      "$tool/diagnostic-patch.json" > "$receipts/instrumentation.json"
  fi
  stage=record-toolchain
  if [[ $1 == 21 ]]; then
    test ! -e "$tool/dist/src/compiler-profile.js"
    cp "$tool/LICENSE" out/bitwarden/LICENSE_nona.txt
    cp "$tool/THIRD_PARTY_NOTICES.md" out/bitwarden/
  fi
  export NONA_CACHE_DIR="$tool/cache"
  {
    node "$tool/dist/cli.js" --version
    (cd "$tool" && sha256sum package-lock.json dist/src/compiler.js)
    printf 'max_old_space_mib=10240\ntimeout_seconds=2400\n'
  } | tee -a "$receipts/toolchain.txt"
  if [[ $1 == sdk-probe ]]; then
    export NONA_PROFILE="$PWD/$receipts/phases.jsonl"
    : > "$NONA_PROFILE"
  fi
  command=(timeout --kill-after=30 2400 node --max-old-space-size=10240
    "$tool/dist/cli.js" build "$input" -o "$out/probe" --target linux-x64)
fi

stage=compile
status=0
/usr/bin/time -f 'elapsed_seconds=%e\nmax_rss_kib=%M\nexit=%x' \
  -o "$receipts/compiler-time.txt" "${command[@]}" || status=$?
printf 'build_exit=%s\n' "$status" | tee "$receipts/compiler-exit.txt"
cat "$receipts/compiler-time.txt"
if [[ $1 == sdk-probe && -n ${2:-} ]]; then
  tail -n 12 "$receipts/phases.jsonl"
  if [[ $status == 0 ]]; then
    grep -q '"phase":"linking"' "$receipts/phases.jsonl"
  fi
fi
if [[ $status == 0 && -n ${2:-} ]]; then
  stage=verify-elf
  file "$out/probe" | tee "$out/file.txt"
  grep -E 'ELF 64-bit.*x86-64' "$out/file.txt"
  (cd "$out" && sha256sum probe > SHA256SUMS && cat SHA256SUMS)
fi
if [[ $status == 0 ]]; then stage=complete; fi
exit "$status"
