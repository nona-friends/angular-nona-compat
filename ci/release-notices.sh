#!/usr/bin/env bash
set -euo pipefail
nona=${1:?Supply the checkout of Nona v0.38.0}
test "$(git -C "$nona" rev-parse HEAD)" = 3a785121c27273241c9b92d2efe42c8dbde96958
dest=$(mktemp -d)
mkdir -p "$dest/notices/nona" release
cp "$nona/LICENSE" "$nona/THIRD_PARTY_NOTICES.md" "$dest/notices/nona/"
cp matrix/18/node_modules/@angular/core/LICENSE "$dest/notices/Angular.txt"
cp matrix/18/node_modules/rxjs/LICENSE.txt "$dest/notices/RxJS.txt"
cp matrix/18/node_modules/tslib/LICENSE.txt "$dest/notices/tslib.txt"
for file in "$dest"/notices/{nona/*,*.txt}; do test -s "$file"; done
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 \
  -czf release/THIRD-PARTY-NOTICES.tar.gz -C "$dest" notices
tar -tzf release/THIRD-PARTY-NOTICES.tar.gz
