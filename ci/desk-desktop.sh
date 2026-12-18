#!/bin/bash
set -euxo pipefail
if [ -z "${DISPLAY:-}" ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends xvfb xauth openbox libgtk-4-1 fonts-dejavu-core xdotool xclip dbus-x11 python3-pyatspi at-spi2-core scrot > /tmp/packages
  for exe in node nodejs chromium firefox electron; do
    if command -v "$exe"; then exit 1; fi
  done
  dpkg-query -W libgtk-4-1
  ldd /native
  export LANG=C.UTF-8 GDK_BACKEND=x11 GTK_A11Y=atspi GSK_RENDERER=cairo
  exec timeout 90 dbus-run-session -- xvfb-run -a bash /ci/desk-desktop.sh
fi
openbox &
timeout 10 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'
/native > /receipts/events.log &
pid=$!
trap 'status=$?; if [ "$status" != 0 ]; then scrot -o /receipts/failure.png || true; kill "$pid" 2>/dev/null || true; fi; cat /receipts/events.log' EXIT
timeout 10 bash -c 'until grep -Fxq ready /receipts/events.log; do kill -0 "$1" || exit 1; sleep .05; done' _ "$pid"
id=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
xdotool windowactivate "$id"
timeout 10 bash -c 'until [ "$(xdotool getactivewindow)" = "$1" ]; do sleep .05; done' _ "$id"
python3 /ci/desk-desktop.py "$pid" "$id"
wait "$pid"
grep -Fx 'closed' /receipts/events.log
