#!/usr/bin/env bash
set -euo pipefail
set -x
major=${1:?Supply the Angular major}
out="out/$major"
archive=nona-0.38.0-linux-x64.tar.gz
mkdir -p "$out/sdk"
curl --fail --silent --show-error --location --retry 3 \
  "https://github.com/nona-friends/nona/releases/download/v0.38.0/$archive" -o "$out/$archive"
printf '%s  %s\n' '809bdfa515a4336709f30374910bfe43659636896a3dbec13ae4551160c70da5' "$out/$archive" | sha256sum -c
tar -xzf "$out/$archive" -C "$out/sdk"
compiler=$(find "$out/sdk" -type f -name nona -print -quit)
test -n "$compiler"
"$compiler" --version
input="$out/probe.js"
if [[ "${2:-}" == module ]]; then input="$out/probe.mjs"; fi
timeout 900 "$compiler" build "$input" -o "$out/probe" --target linux-x64
file "$out/probe" | tee "$out/file.txt"
grep -E 'ELF 64-bit.*x86-64' "$out/file.txt"
(cd "$out" && sha256sum probe > SHA256SUMS && cat SHA256SUMS)
