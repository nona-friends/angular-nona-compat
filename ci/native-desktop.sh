#!/bin/bash
set -euxo pipefail
if [ -z "${DISPLAY:-}" ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends xvfb xauth openbox libgtk-4-1 fonts-dejavu-core xdotool dbus-x11 > /tmp/packages
  for exe in node nodejs chromium firefox electron; do
    if command -v "$exe"; then exit 1; fi
  done
  dpkg-query -W libgtk-4-1
  ldd /native
  export LANG=C.UTF-8 GDK_BACKEND=x11 GTK_A11Y=none GSK_RENDERER=cairo
  exec timeout 60 dbus-run-session -- xvfb-run -a bash /desktop.sh
fi
openbox &
timeout 10 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'
/native > /tmp/events &
pid=$!
trap 'cat /tmp/events' EXIT
expect() {
  timeout 10 bash -c 'until grep -Fxq "$1" /tmp/events; do kill -0 "$2" || exit 1; sleep .05; done' _ "$1" "$pid"
}
expect ready
id=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
test -n "$id"
xdotool windowactivate "$id"
timeout 10 bash -c 'until [ "$(xdotool getactivewindow)" = "$1" ]; do sleep .05; done' _ "$id"
# The fixed counter fixture has padding 16, a 32-pixel label and a 12-pixel gap.
xdotool mousemove --window "$id" 90 80
for count in {1..10}; do
  xdotool click 1
  expect "count $count"
done
xdotool key alt+F4
wait "$pid"
grep -Fx 'closed 10' /tmp/events
