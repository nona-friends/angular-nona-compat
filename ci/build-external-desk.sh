#!/bin/bash
set -euxo pipefail
root=$(pwd)
mkdir -p out/18 out/receipts
consumer=$(mktemp -d "$root/out/external-desk-XXXXXX")
npm pack --pack-destination "$consumer"
cp matrix/18/package.json matrix/18/package-lock.json "$consumer/"
mkdir "$consumer/src"
cp src/desk-components.ts src/desk.html src/ticket-store.ts "$consumer/src/"
cp consumer/desk-main.ts "$consumer/src/main.ts"
(
  cd "$consumer"
  npm install --ignore-scripts --no-audit --no-fund ./angular-nona-compat-0.1.0.tgz
  npm ci --offline --ignore-scripts --no-audit --no-fund
  if [ "${1:-}" = bundle ]; then
    node node_modules/angular-nona-compat/consumer-cli.mjs 18 src main.ts "$root/out/external-desk.js"
  else
    node node_modules/angular-nona-compat/consumer-cli.mjs 18 src main.ts "$root/out/18/probe" --elf
  fi
)
cp "$consumer/package-lock.json" out/receipts/consumer-lock.json
if [ "${1:-}" = bundle ]; then
  test -s out/external-desk.js
else
  test -x out/18/probe
  file out/18/probe
fi
