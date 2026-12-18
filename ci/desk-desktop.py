"""Drive real GTK controls by accessible label and X11 pointer coordinates."""
import subprocess
import sys
import time

import pyatspi

pid = int(sys.argv[1])
window_id = sys.argv[2]
desktop = pyatspi.Registry.getDesktop(0)


def walk(node):
    yield node
    for child in node:
        yield from walk(child)


def find(name, role, enabled=True):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        matches = []
        for app in desktop:
            if app.get_process_id() != pid:
                continue
            for node in walk(app):
                if node.name != name or node.getRole() != role:
                    continue
                state = node.getState()
                if not state.contains(pyatspi.STATE_SHOWING):
                    continue
                if enabled and not state.contains(pyatspi.STATE_SENSITIVE):
                    continue
                matches.append(node)
        if len(matches) == 1:
            return matches[0]
        time.sleep(.05)
    raise AssertionError(f"Missing unique live control {name}")


def xdo(*args):
    subprocess.run(["xdotool", *map(str, args)], check=True)


def click(name, role=pyatspi.ROLE_PUSH_BUTTON):
    node = find(name, role)
    bounds = node.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
    assert bounds.width > 0 and bounds.height > 0, (name, bounds)
    xdo("mousemove", "--window", window_id, bounds.x + bounds.width // 2, bounds.y + bounds.height // 2, "click", 1)
    print("clicked", name, bounds, flush=True)


def paste(value):
    subprocess.run(["xclip", "-selection", "clipboard"], input=value.encode(), check=True)
    xdo("key", "ctrl+a", "ctrl+v")


def wait_text(name, expected):
    deadline = time.monotonic() + 10
    actual = None
    while time.monotonic() < deadline:
        node = find(name, pyatspi.ROLE_TEXT)
        text = node.queryText()
        actual = text.getText(0, text.characterCount)
        if actual == expected:
            print("observed entry", name, repr(actual), flush=True)
            return
        time.sleep(.05)
    raise AssertionError(f"{name}: expected {expected!r}, observed {actual!r}")


click("Далее")
find("№6", pyatspi.ROLE_PUSH_BUTTON)
click("Поиск", pyatspi.ROLE_TEXT)
paste("Печать 250")
find("№250", pyatspi.ROLE_PUSH_BUTTON)
xdo("key", "ctrl+a", "BackSpace")
find("№1", pyatspi.ROLE_PUSH_BUTTON)
click("Открытые")
find("№9", pyatspi.ROLE_PUSH_BUTTON)
click("Все")
click("№1")
click("Название", pyatspi.ROLE_TEXT)
paste("Новый заголовок")
wait_text("Название", "Новый заголовок")
click("Отмена")
click("№1")
wait_text("Название", "Доступ 1")
click("Название", pyatspi.ROLE_TEXT)
paste("Новый заголовок")
wait_text("Название", "Новый заголовок")
click("Статус")
click("Сохранить")
click("Поиск", pyatspi.ROLE_TEXT)
paste("Новый заголовок")
find("№1", pyatspi.ROLE_PUSH_BUTTON)
click("Вернуть")
xdo("key", "alt+F4")
print("PASS native desk paging, Cyrillic search, filter, cancel, save, undo and close", flush=True)
