"""Drive GTK controls using AT-SPI observations and X11 keyboard/pointer input."""
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import time

import pyatspi

pid = int(sys.argv[1])
window_id = sys.argv[2]
size = int(os.environ.get("NONA_DESK_RECORDS", "250"))
desktop = pyatspi.Registry.getDesktop(0)
receipts = Path("/receipts")


def walk(node):
    yield node
    for child in node:
        yield from walk(child)


def nodes():
    for app in desktop:
        if app.get_process_id() == pid:
            yield from walk(app)


def find(name, role, enabled=False):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        for node in nodes():
            if node.name != name or node.getRole() != role:
                continue
            state = node.getState()
            if state.contains(pyatspi.STATE_SHOWING) and (
                not enabled or state.contains(pyatspi.STATE_SENSITIVE)
            ):
                return node
        time.sleep(.05)
    raise AssertionError(f"Missing live control {name}")


def label(name):
    return find(name, pyatspi.ROLE_LABEL)


def button(name):
    return find(name, pyatspi.ROLE_PUSH_BUTTON, True)


def entry(name):
    return find(name, pyatspi.ROLE_TEXT, True)


def xdo(*args):
    subprocess.run(["xdotool", *map(str, args)], check=True)


def click(name, role=pyatspi.ROLE_PUSH_BUTTON):
    node = find(name, role, True)
    bounds = node.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
    assert bounds.width > 0 and bounds.height > 0, (name, bounds)
    xdo("mousemove", "--window", window_id,
        bounds.x + bounds.width // 2, bounds.y + bounds.height // 2, "click", 1)
    print("clicked", name, bounds, flush=True)


def paste(value, replace=True):
    subprocess.run(["xclip", "-selection", "clipboard"], input=value.encode(), check=True)
    if replace:
        xdo("key", "ctrl+a")
    xdo("key", "ctrl+v")


def read(name):
    text = entry(name).queryText()
    return text.getText(0, text.characterCount)


def wait_text(name, value):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if read(name) == value:
            return
        time.sleep(.02)
    raise AssertionError(f"Entry {name} did not become {value!r}: observed {read(name)!r}")


def rss():
    for line in Path(f"/proc/{pid}/status").read_text().splitlines():
        if line.startswith("VmRSS:"):
            return int(line.split()[1])
    raise AssertionError("RSS unavailable")


pages = math.ceil(size / 5)
label(f"Заявок: {size} · 1/{pages}")
button("№1")
startup = (time.monotonic_ns() - int((receipts / "launch-ns").read_text())) / 1e6
rss_start = rss()
subprocess.run(["scrot", "-o", str(receipts / "initial.png")], check=True)
click("Далее")
button("№6")
label(f"Заявок: {size} · 2/{pages}")
click("Поиск", pyatspi.ROLE_TEXT)
paste("Печть")
label("Ничего не найдено")
xdo("key", "Home", "Right", "Right", "Right")
paste("а", replace=False)
wait_text("Поиск", "Печать")
label(f"Заявок: {size // 2} · 1/{math.ceil(size / 10)}")
xdo("key", "Home", "shift+Right", "shift+Right", "shift+Right")
before = entry("Поиск").queryText()
assert before.getNSelections() == 1
selection = before.getSelection(0)
caret = before.caretOffset
xdo("key", "ctrl+r")
button(f"№{size}")
after = entry("Поиск")
assert after.getState().contains(pyatspi.STATE_FOCUSED)
text = after.queryText()
assert text.getText(0, text.characterCount) == "Печать"
assert text.getSelection(0) == selection and text.caretOffset == caret
xdo("key", "ctrl+r")
button("№2")
xdo("key", "ctrl+a", "BackSpace")
label(f"Заявок: {size} · 1/{pages}")
click("Открытые")
button("№9")
label(f"Заявок: {size // 2} · 1/{math.ceil(size / 10)}")
click("Все")
button("№1")
click("№1")
click("Название", pyatspi.ROLE_TEXT)
paste("Новый заголовок")
wait_text("Название", "Новый заголовок")
click("Отмена")
click("№1")
assert read("Название") == "Доступ 1"
click("Название", pyatspi.ROLE_TEXT)
paste("   ")
wait_text("Название", "   ")
click("Сохранить")
label("Введите название")
click("Название", pyatspi.ROLE_TEXT)
paste("Новый заголовок")
wait_text("Название", "Новый заголовок")
click("Статус")
label("Закрыта · Срочный")
click("Сохранить")
label("#1 · Новый заголовок · Закрыта · Срочный")
click("Вернуть")
label("#1 · Доступ 1 · Открыта · Срочный")
click("Создать")
click("Название", pyatspi.ROLE_TEXT)
paste("Проверка связи")
wait_text("Название", "Проверка связи")
click("Сохранить")
label(f"Заявок: {size + 1} · 1/{pages + 1}")
click("Поиск", pyatspi.ROLE_TEXT)
paste("Проверка связи")
button(f"№{size + 1}")
click("Вернуть")
label("Ничего не найдено")
click("Поиск", pyatspi.ROLE_TEXT)
xdo("key", "ctrl+a", "BackSpace")
button("№1")

# Measure time from dispatching real keyboard input to the changed native
# accessibility label. This includes X11 delivery and observation overhead.
samples = []
for index in range(30):
    needle = "Печать 250" if index % 2 == 0 else ""
    wanted = "Заявок: 1 · 1/1" if needle else f"Заявок: {size} · 1/{pages}"
    start = time.monotonic_ns()
    if needle:
        paste(needle)
    else:
        xdo("key", "ctrl+a", "BackSpace")
    label(wanted)
    samples.append((time.monotonic_ns() - start) / 1e6)

# Observe the control tree after each editor close, including the absence
# of editor controls. Logical tests separately check listener counts.
def visible_controls():
    return sum(node.getRole() in (pyatspi.ROLE_PUSH_BUTTON, pyatspi.ROLE_TEXT)
               and node.getState().contains(pyatspi.STATE_SHOWING) for node in nodes())


baseline = visible_controls()
if size == 250:
    for i in range(100):
        click("№1")
        entry("Название")
        click("Отмена")
        button("№1")
        deadline = time.monotonic() + 10
        while visible_controls() != baseline and time.monotonic() < deadline:
            time.sleep(.05)
        assert visible_controls() == baseline, (i, visible_controls(), baseline)
rss_end = rss()
ordered = sorted(samples)
def percentile(p):
    return ordered[math.ceil(p * len(ordered)) - 1]
report = {
    "backend": "X11/Xvfb", "records": size, "samples": len(samples),
    "startup_to_native_label_ms": startup, "binary_bytes": Path("/native").stat().st_size,
    "rss_kib_start": rss_start, "rss_kib_end": rss_end,
    "input_to_observed_native_label_ms": {
        "p50": percentile(.50), "p95": percentile(.95), "p99": percentile(.99)
    },
    "samples_ms": samples, "native_editor_cycles": 100 if size == 250 else 0
}
(receipts / "metrics.json").write_text(json.dumps(report, indent=2))
subprocess.run(["scrot", "-o", str(receipts / "final.png")], check=True)
xdo("key", "alt+F4")
print("PASS native desk scenario and responsiveness", json.dumps(report), flush=True)
