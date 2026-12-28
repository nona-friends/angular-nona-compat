#!/usr/bin/env bash
set -euo pipefail
if [[ ${1:-} != --x11 ]]; then
  test -z "${DISPLAY:-}"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends xvfb xauth openbox libgtk-4-1 fonts-dejavu-core xdotool dbus-x11 python3-pyatspi at-spi2-core > /tmp/packages
  for exe in node nodejs npm chromium firefox electron; do
    if command -v "$exe"; then exit 1; fi
  done
  dpkg-query -W libgtk-4-1
  ldd /native | tee /receipts/libraries.txt
  if grep -F 'not found' /receipts/libraries.txt; then exit 1; fi
  export LANG=C.UTF-8 GTK_A11Y=atspi GDK_BACKEND=x11 GSK_RENDERER=cairo
  exec timeout --kill-after=5 110 dbus-run-session -- xvfb-run -a bash /ci/forms-desktop.sh --x11
fi
[[ $DISPLAY == :* && $XAUTHORITY == */xvfb-run.*/Xauthority ]]
openbox &
timeout 10 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'
/native > /tmp/forms-events &
pid=$!
trap 'status=$?; if ((status)); then kill "$pid" 2>/dev/null || true; fi; cat /tmp/forms-events' EXIT
timeout 20 bash -c 'until grep -Fxq ready /tmp/forms-events; do kill -0 "$1" || exit 1; sleep .05; done' _ "$pid"
id=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
xdotool windowactivate --sync "$id"
python3 -u /ci/forms-desktop.py "$pid" "$id"
xdotool key alt+F4
wait "$pid"
test "$(grep -Fxc closed /tmp/forms-events)" = 1
test ! -d "/proc/$pid"
echo 'PASS Angular forms GTK X11'
