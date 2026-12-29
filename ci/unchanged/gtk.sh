#!/usr/bin/env bash
set -euo pipefail
if [ "${1:-}" != "--xvfb" ]; then
  test -z "${DISPLAY:-}"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends xvfb xauth openbox libgtk-4-1 fonts-dejavu-core xdotool xclip dbus-x11 python3-pyatspi at-spi2-core scrot >/tmp/packages
  for exe in node nodejs npm chromium firefox electron; do
    if command -v "$exe"; then exit 1; fi
  done
  dpkg-query -W libgtk-4-1
  ldd /native | tee /receipts/libraries.txt
  if grep -Ei 'lib(node|webkit|cef)|not found' /receipts/libraries.txt; then exit 1; fi
  export LANG=C.UTF-8 GTK_A11Y=atspi GDK_BACKEND=x11 GSK_RENDERER=cairo
  if [[ "${1:-}" == zone ]]; then
    timeout 90 dbus-run-session -- xvfb-run -a bash /ci/gtk.sh --xvfb zone-destroy
  fi
  exec timeout 90 dbus-run-session -- xvfb-run -a bash /ci/gtk.sh --xvfb "${1:-todomvc}"
fi
[[ ${DISPLAY:-} == :* && ${XAUTHORITY:-} == */xvfb-run.*/Xauthority ]]
openbox &
timeout 10 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'
events=/receipts/events.log
if [[ "$2" == zone-destroy ]]; then events=/receipts/module-destroy.log; fi
/native >"$events" 2>&1 &
pid=$!
trap 'status=$?; if [ "$status" != 0 ]; then scrot -o /receipts/failure.png || true; kill "$pid" 2>/dev/null || true; fi; cat "$events"' EXIT
id=$(timeout 15 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
xdotool windowactivate "$id"
timeout 10 bash -c 'until [ "$(xdotool getactivewindow)" = "$1" ]; do sleep .05; done' _ "$id"
python3 /ci/gtk.py "$pid" "$id" "$2"
wait "$pid"
test ! -d "/proc/$pid"
if [[ "$2" == zone || "$2" == zone-destroy ]]; then
  test "$(grep -Fxc 'PASS zone destroy 2 1' "$events")" = 1
  test "$(grep -c '^PASS zone destroy ' "$events")" = 1
fi
echo "PASS native GTK X11 $2 input, cleanup and exit 0"
