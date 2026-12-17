#!/usr/bin/env bash
set -euo pipefail
set -x
cd /probe
for executable in node nodejs npm chromium chromium-browser firefox electron; do
  if command -v "$executable"; then exit 1; fi
done
sha256sum -c SHA256SUMS
# ldd returns 1 for static executables. Record its output and status as evidence.
set +e
ldd ./probe 2>&1
echo "ldd exit=$?"
timeout 45 ./probe > runtime.log 2>&1
status=$?
set -e
cat runtime.log
echo "ELF exit=$status"
test "$status" -eq 0
grep -Fx "Angular ${1:?Supply the Angular version} rendered 0, 2, 4" runtime.log
grep -Fx 'PASS 2/4 destroyed=1 listeners=0' runtime.log
