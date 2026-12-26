#!/usr/bin/env bash
set -euo pipefail
out=out/native-commands
mkdir -p "$out/receipts"
stage=control
trap 'printf "stage=%s\nexit=%s\n" "$stage" "$?" > "$out/receipts/status.txt"' EXIT
sha256sum "$out/probe.js" test-gui.mjs > "$out/receipts/input.sha256"
timeout 30 node "$out/probe.js" | tee "$out/receipts/node.log"
grep -Fx 'PASS installed AOT, 100 shortcut cycles, synthetic form, clipboard and close' "$out/receipts/node.log"
stage=compile
bash ci/build-elf.sh native-commands
chmod 755 "$out/probe"
cp "$out/file.txt" "$out/SHA256SUMS" "$out/receipts/"
stage=runtime
docker run --rm --read-only --network none --cap-drop=ALL --user nobody \
  -v "$PWD/$out/probe:/probe:ro" ubuntu:24.04 bash -ec '
    for exe in node nodejs npm chromium firefox electron; do
      if command -v "$exe"; then exit 1; fi
    done
    timeout 60 /probe
  ' | tee "$out/receipts/elf.log"
stage=compare
cmp "$out/receipts/node.log" "$out/receipts/elf.log"
stage=complete
