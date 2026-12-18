#!/bin/bash
set -euxo pipefail
if [ -z "${DISPLAY:-}" ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends xvfb xauth openbox libgtk-4-1 fonts-dejavu-core xdotool dbus-x11 python3-pyatspi at-spi2-core scrot > /tmp/packages
  for exe in node nodejs npm chromium firefox electron; do
    if command -v "$exe"; then exit 1; fi
  done
  dpkg-query -W libgtk-4-1
  ldd /native
  export LANG=C.UTF-8 GTK_A11Y=atspi GDK_BACKEND=x11 GSK_RENDERER=cairo
  exec timeout 90 dbus-run-session -- xvfb-run -a bash /ci/consumer-desktop.sh
fi
openbox &
timeout 10 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'
/native > /receipts/events.log &
pid=$!
trap 'status=$?; if [ "$status" != 0 ]; then scrot -o /receipts/failure.png || true; kill "$pid" 2>/dev/null || true; fi; cat /receipts/events.log' EXIT
timeout 20 bash -c 'until grep -Fxq ready /receipts/events.log; do kill -0 "$1" || exit 1; sleep .05; done' _ "$pid"
id=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
xdotool windowactivate "$id"
timeout 10 bash -c 'until [ "$(xdotool getactivewindow)" = "$1" ]; do sleep .05; done' _ "$id"
python3 - "$pid" "$id" <<'PY'
import pyatspi
import subprocess
import sys
import time

pid, wid = int(sys.argv[1]), sys.argv[2]
desktop = pyatspi.Registry.getDesktop(0)

def walk(node):
    yield node
    for child in node:
        yield from walk(child)

def find(name, role):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        for app in desktop:
            if app.get_process_id() != pid:
                continue
            for node in walk(app):
                if node.name == name and node.getRole() == role and node.getState().contains(pyatspi.STATE_SHOWING):
                    return node
        time.sleep(.05)
    raise AssertionError(f"Missing native accessible name {name}")

find("Второй 0", pyatspi.ROLE_LABEL)
button = find("Добавить", pyatspi.ROLE_PUSH_BUTTON)
assert button.getState().contains(pyatspi.STATE_SENSITIVE)
b = button.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
assert b.width > 0 and b.height > 0
subprocess.run(["xdotool","mousemove","--window",wid,str(b.x+b.width//2),str(b.y+b.height//2),"click","1"],check=True)
find("Второй 1", pyatspi.ROLE_LABEL)
subprocess.run(["scrot","-o","/receipts/accepted.png"],check=True)
subprocess.run(["xdotool","key","alt+F4"],check=True)
print("PASS installed consumer native ELF, changed SFC/AOT template and real GTK click")
PY
wait "$pid"
grep -Fx 'closed' /receipts/events.log
test ! -d "/proc/$pid"
