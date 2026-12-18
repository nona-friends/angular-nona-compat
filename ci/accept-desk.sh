#!/bin/bash
set -euxo pipefail
if [ -z "${DISPLAY:-}" ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends xvfb xauth openbox libgtk-4-1 fonts-dejavu-core xdotool xclip dbus-x11 python3-pyatspi at-spi2-core scrot > /tmp/packages
  for exe in node nodejs npm chromium chromium-browser firefox electron; do
    if command -v "$exe"; then exit 1; fi
  done
  dpkg-query -W libgtk-4-1
  ldd /native
  uname -a
  export LANG=C.UTF-8 GDK_BACKEND=x11 GTK_A11Y=atspi GSK_RENDERER=cairo
  # Full AT-SPI tree observations during 100 editor cycles need runner headroom.
  exec timeout 2100 dbus-run-session -- xvfb-run -a bash /ci/accept-desk.sh
fi
openbox &
timeout 10 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'
python3 -c 'import time; print(time.monotonic_ns())' > /receipts/launch-ns
/native > /receipts/events.log &
pid=$!
trap 'status=$?; if [ "$status" != 0 ]; then scrot -o /receipts/failure.png || true; kill "$pid" 2>/dev/null || true; fi; cat /receipts/events.log' EXIT
timeout 20 bash -c 'until grep -Fxq ready /receipts/events.log; do kill -0 "$1" || exit 1; sleep .05; done' _ "$pid"
id=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
xdotool windowactivate "$id"
timeout 10 bash -c 'until [ "$(xdotool getactivewindow)" = "$1" ]; do sleep .05; done' _ "$id"
python3 /ci/accept-desk.py "$pid" "$id"
wait "$pid"
grep -Fx 'closed' /receipts/events.log
test ! -d "/proc/$pid"
