#!/bin/bash
set -euxo pipefail
if [ "${1:-}" != "--in-xvfb" ]; then
  # This container fixture must never use an inherited desktop selection.
  test -z "${DISPLAY:-}"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends xvfb xauth openbox libgtk-4-1 fonts-dejavu-core xdotool xclip dbus-x11 python3-pyatspi at-spi2-core scrot > /tmp/packages
  for exe in node nodejs npm chromium firefox electron; do
    if command -v "$exe"; then exit 1; fi
  done
  dpkg-query -W libgtk-4-1
  ldd /native
  export LANG=C.UTF-8 GTK_A11Y=atspi GDK_BACKEND=x11 GSK_RENDERER=cairo
  exec timeout 90 dbus-run-session -- xvfb-run -a bash /ci/consumer-desktop.sh --in-xvfb
fi
[[ ${DISPLAY:-} == :* && ${XAUTHORITY:-} == */xvfb-run.*/Xauthority ]]
openbox &
timeout 10 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'
NONA_CONSUMER_CLIPBOARD_TEST=1 /native > /receipts/events.log &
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

def center(node):
    b = node.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
    if b.width <= 0 or b.height <= 0:
        return None
    geometry = subprocess.check_output(["xdotool", "getwindowgeometry", "--shell", wid],
                                       text=True, timeout=5)
    size = dict(line.split("=", 1) for line in geometry.splitlines() if "=" in line)
    x, y = b.x + b.width // 2, b.y + b.height // 2
    return (str(x), str(y)) if 0 <= x < int(size["WIDTH"]) and 0 <= y < int(size["HEIGHT"]) else None

def find(name, role, *, clickable=False):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        try:
            for app in desktop:
                if app.get_process_id() != pid:
                    continue
                for node in walk(app):
                    if node.getRole() == role and (name is None or node.name == name) and node.getState().contains(pyatspi.STATE_SHOWING):
                        if not clickable or center(node):
                            return node
        except GLib.Error:
            pass  # GTK may replace an accessible while a popup opens.
        time.sleep(.05)
    raise AssertionError(f"Missing native accessible name {name}")

def click(node):
    assert node.getState().contains(pyatspi.STATE_SENSITIVE)
    point = center(node)
    assert point is not None
    subprocess.run(["xdotool", "mousemove", "--window", wid, *point, "click", "1"], check=True, timeout=5)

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
click(find("Show rows", pyatspi.ROLE_PUSH_BUTTON))
anchor = center(find("Hide rows", pyatspi.ROLE_PUSH_BUTTON, clickable=True))
assert anchor is not None
# Drive the actual root scroll container. The long form stays expanded
# through the return click so content shrink cannot cause a false pass.
subprocess.run(["xdotool", "mousemove", "--window", wid, *anchor,
                "click", "--repeat", "52", "--delay", "25", "5"], check=True, timeout=8)
click(find("Return to top", pyatspi.ROLE_PUSH_BUTTON, clickable=True))
find("Второй 2", pyatspi.ROLE_LABEL, clickable=True)
find("Hide rows", pyatspi.ROLE_PUSH_BUTTON)
find("Selected choice-297", pyatspi.ROLE_LABEL)
subprocess.run(["scrot","-o","/receipts/accepted.png"],check=True)
click(find("Hide rows", pyatspi.ROLE_PUSH_BUTTON, clickable=True))
# Compare exact UTF-8 bytes inside the disposable X server. Do not forward
# selection contents to the shell, diagnostics or the receipt directory.
def copied():
    result = subprocess.run(["xclip", "-selection", "clipboard", "-out", "-target", "UTF8_STRING"],
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=3)
    return result.returncode == 0 and result.stdout == "Проверка 🧪\nGTK\t42".encode("utf-8")

if copied():
    raise AssertionError("Unexpected clipboard write before the copy action")
click(find("Copy test text", pyatspi.ROLE_PUSH_BUTTON, clickable=True))
deadline = time.monotonic() + 10
while not copied():
    if time.monotonic() >= deadline:
        raise AssertionError("Private X11 clipboard did not match the test fixture")
    time.sleep(.05)
click(find("Test inputs", pyatspi.ROLE_PUSH_BUTTON, clickable=True))
def visible_pair():
    fields = [find(name, pyatspi.ROLE_TEXT, clickable=True) for name in ("Поиск", "Копия")]
    boxes = [node.queryComponent().getExtents(pyatspi.WINDOW_COORDS) for node in fields]
    geometry = subprocess.check_output(["xdotool", "getwindowgeometry", "--shell", wid],
                                       text=True, timeout=5)
    size = dict(line.split("=", 1) for line in geometry.splitlines() if "=" in line)
    assert all(0 <= box.x < box.x + box.width <= int(size["WIDTH"])
               and 0 <= box.y < box.y + box.height <= int(size["HEIGHT"]) for box in boxes)
    assert boxes[0].x + boxes[0].width <= boxes[1].x
    return fields

field, mirror = visible_pair()
deadline = time.monotonic() + 10
while not field.getState().contains(pyatspi.STATE_FOCUSED):
    if time.monotonic() >= deadline:
        raise AssertionError("NInput did not receive initial focus")
    time.sleep(.05)

def keys(*names):
    subprocess.run(["xdotool", "key", *names], check=True, timeout=5)

def paste(value):
    subprocess.run(["xclip", "-selection", "clipboard"], input=value.encode("utf-8"), check=True, timeout=3)
    keys("ctrl+v")

def selected():
    text = field.queryText()
    return (field.getState().contains(pyatspi.STATE_FOCUSED)
            and text.getNSelections() == 1 and tuple(text.getSelection(0)) == (0, 3))

def value_of(entry):
    text = entry.queryText()
    return text.getText(0, text.characterCount)

def edit_count():
    app = next(app for app in desktop if app.get_process_id() == pid)
    counts = [int(node.name.split()[-1]) for node in walk(app)
              if node.getRole() == pyatspi.ROLE_LABEL and (node.name or "").startswith("Plain · edits ")
              and node.getState().contains(pyatspi.STATE_SHOWING)]
    assert len(counts) == 1
    return counts[0]

paste("ген")
find("Фильтр ген", pyatspi.ROLE_LABEL)
visible_pair()
assert value_of(mirror) == "ген"
keys("ctrl+a")
deadline = time.monotonic() + 10
while not selected():
    if time.monotonic() >= deadline:
        raise AssertionError("GTK did not report the selected Cyrillic text")
    time.sleep(.05)
caret = field.queryText().caretOffset
keys("F8")
find("Plain · edits 0", pyatspi.ROLE_LABEL)
assert selected() and field.queryText().caretOffset == caret
click(mirror)
keys("ctrl+a")
paste("Сервер")
find("Фильтр Сервер", pyatspi.ROLE_LABEL)
# GTK can report replacement as deletion followed by insertion. A
# programmatic change must leave the observed user edit count unchanged.
edits = edit_count()
assert edits > 0 and value_of(field) == "Сервер"
click(find("Set query", pyatspi.ROLE_PUSH_BUTTON, clickable=True))
find("Фильтр Программа", pyatspi.ROLE_LABEL)
assert edit_count() == edits and value_of(mirror) == "Программа"
click(field)
keys("ctrl+a", "BackSpace")
find("Поиск", pyatspi.ROLE_LABEL)
find("Копия", pyatspi.ROLE_LABEL)
visible_pair()
assert value_of(field) == value_of(mirror) == "" and edit_count() == edits
print("PASS installed typed controls, Cyrillic, preserved selection and no programmatic echo")
click(field)
keys("Return")
find("Query submitted 1", pyatspi.ROLE_LABEL)
assert value_of(field) == "" and edit_count() == edits
print("PASS Return from an external NInput submitted its owner exactly once")
subprocess.run(["xdotool","key","alt+F4"],check=True)
print("PASS installed consumer ELF, GTK selection, hidden restore, native wheel and return to start")
PY
wait "$pid"
grep -Fx 'closed' /receipts/events.log
test ! -d "/proc/$pid"
echo 'PASS installed consumer native ELF clipboard on private X11'
