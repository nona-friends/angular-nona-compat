#!/usr/bin/env bash
# Test the Desktop HTTP boundary independently of the large SDK compiler job.
set -euo pipefail
out=out/transport
mkdir -p "$out/receipts"
stage=source
trap 'printf "stage=%s\nexit=%s\n" "$stage" "$?" > "$out/receipts/status.txt"' EXIT
cp consumer/bitwarden/sdk/transport-probe.js "$out/probe.js"
cp consumer/bitwarden/sdk/http.js "$out/http.js"
sha256sum "$out/probe.js" "$out/http.js" | tee "$out/receipts/input.sha256"
stage=control
python3 -B ci/bitwarden-transport.py node "$out/probe.js" | tee "$out/receipts/node.log"
stage=compile
bash ci/build-elf.sh transport
chmod 755 "$out/probe"
cp "$out/file.txt" "$out/SHA256SUMS" "$out/receipts/"
stage=runtime-image
docker build -t isolated-transport - <<'DOCKER'
FROM ubuntu:24.04
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends python3
USER nobody
DOCKER
stage=run
docker run --rm --read-only --network none --cap-drop=ALL \
  -v "$PWD/ci:/ci:ro" -v "$PWD/$out/probe:/probe:ro" isolated-transport \
  bash -ec '
    for exe in node npm nodejs chromium electron; do
      if command -v "$exe"; then exit 1; fi
    done
    python3 -B /ci/bitwarden-transport.py /probe
  ' | tee "$out/receipts/elf.log"
stage=compare
cmp "$out/receipts/node.log" "$out/receipts/elf.log"
stage=complete
