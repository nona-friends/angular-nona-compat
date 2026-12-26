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
from gi.repository import GLib

pid, wid = int(sys.argv[1]), sys.argv[2]
desktop = pyatspi.Registry.getDesktop(0)

def walk(node):
    yield node
    for child in node:
        if child is not None:
            yield from walk(child)

def find(name, role):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        try:
            for app in desktop:
                if app.get_process_id() != pid:
                    continue
                for node in walk(app):
                    if node.getRole() == role and (name is None or node.name == name) and node.getState().contains(pyatspi.STATE_SHOWING):
                        return node
        except GLib.Error:
            pass  # GTK may replace an accessible while a popup opens.
        time.sleep(.05)
    raise AssertionError(f"Missing native accessible name {name}")

def click(node):
    assert node.getState().contains(pyatspi.STATE_SENSITIVE)
    b = node.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
    assert b.width > 0 and b.height > 0
    subprocess.run(["xdotool", "mousemove", "--window", wid, str(b.x + b.width//2),
                    str(b.y + b.height//2), "click", "1"], check=True, timeout=5)

find("Второй 0", pyatspi.ROLE_LABEL)
find("Selected choice-299", pyatspi.ROLE_LABEL)
click(find("Добавить", pyatspi.ROLE_PUSH_BUTTON))
find("Второй 1", pyatspi.ROLE_LABEL)
click(find(None, pyatspi.ROLE_COMBO_BOX))
# Wait for an adjacent item in the actual popup. The selected value alone
# might also be exposed when the dropdown is closed.
find("choice-298", pyatspi.ROLE_LABEL)
subprocess.run(["xdotool", "key", "Up", "Return"], check=True, timeout=5)
find("Selected choice-298", pyatspi.ROLE_LABEL)
click(find("Hide choices", pyatspi.ROLE_PUSH_BUTTON))
find("Show choices", pyatspi.ROLE_PUSH_BUTTON)
# Wait for the same process to publish the hidden state in its accessibility tree.
deadline = time.monotonic() + 10
while time.monotonic() < deadline:
    try:
        app = next((app for app in desktop if app.get_process_id() == pid), None)
        if app is not None:
            showing = [node for node in walk(app) if node.getState().contains(pyatspi.STATE_SHOWING)]
            if (any(node.name == "Show choices" for node in showing)
                    and not any(node.getRole() == pyatspi.ROLE_COMBO_BOX for node in showing)):
                break
    except GLib.Error:
        pass
    time.sleep(.05)
else:
    raise AssertionError("The hidden dropdown is still visible")
click(find("Show choices", pyatspi.ROLE_PUSH_BUTTON))
find("Hide choices", pyatspi.ROLE_PUSH_BUTTON)
find("Selected choice-298", pyatspi.ROLE_LABEL)
click(find(None, pyatspi.ROLE_COMBO_BOX))
find("choice-297", pyatspi.ROLE_LABEL)
subprocess.run(["xdotool", "key", "Up", "Return"], check=True, timeout=5)
find("Selected choice-297", pyatspi.ROLE_LABEL)
find("Второй 1", pyatspi.ROLE_LABEL)
subprocess.run(["scrot","-o","/receipts/accepted.png"],check=True)
subprocess.run(["xdotool","key","alt+F4"],check=True)
print("PASS installed consumer native ELF, AOT template, GTK click, selection and hidden dropdown restore")
PY
wait "$pid"
grep -Fx 'closed' /receipts/events.log
test ! -d "/proc/$pid"
