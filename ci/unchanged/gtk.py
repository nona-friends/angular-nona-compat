"""Drive the original TodoMVC or the separate scheduling probe through X11."""
import subprocess
import sys
import time
import pyatspi as a
from gi.repository import GLib

pid, wid = int(sys.argv[1]), sys.argv[2]
desktop = a.Registry.getDesktop(0)


def walk(node):
    yield node
    for child in node:
        if child is not None:
            yield from walk(child)


def until(description, inspect):
    deadline = time.monotonic() + 10
    last = []
    while time.monotonic() < deadline:
        try:
            app = next((app for app in desktop if app.get_process_id() == pid), None)
            if app is not None:
                showing = [n for n in walk(app) if n.getState().contains(a.STATE_SHOWING)]
                last = [(n.getRoleName(), n.name) for n in showing]
                result = inspect(showing)
                if result:
                    return result
        except GLib.Error:
            pass  # A widget may have been replaced during traversal.
        time.sleep(.05)
    raise AssertionError((description, last))


def find(role, name=None):
    return until((role, name), lambda nodes: next((n for n in nodes if n.getRole() == role
                                                  and (name is None or n.name == name)), None))


def click(node):
    box = node.queryComponent().getExtents(a.WINDOW_COORDS)
    assert box.width > 0 and box.height > 0
    assert node.getState().contains(a.STATE_SENSITIVE)
    subprocess.run(["xdotool", "mousemove", "--window", wid, str(box.x + box.width // 2),
                    str(box.y + box.height // 2), "click", "1"], timeout=5, check=True)


def key(name):
    subprocess.run(["xdotool", "key", name], timeout=5, check=True)


def entry_value(node):
    text = node.queryText()
    return text.getText(0, text.characterCount)


def label(nodes, name):
    return any(n.getRole() == a.ROLE_LABEL and n.name.strip() == name for n in nodes)


if sys.argv[3] in ("zone", "zone-destroy"):
    find(a.ROLE_LABEL, "In zone true")
    for count in range(2):
        click(find(a.ROLE_PUSH_BUTTON, f"Count {count}"))
        find(a.ROLE_PUSH_BUTTON, f"Count {count + 1}")
    print("PASS zone.js NgModule, two clicks and ordinary field updates after Promise and timer")
    if sys.argv[3] == "zone-destroy":
        click(find(a.ROLE_PUSH_BUTTON, "Destroy module"))
    else:
        key("alt+F4")
    sys.exit(0)

assert sys.argv[3] == "todomvc"
entry = find(a.ROLE_TEXT)
for value in ("Первая", "Вторая"):
    click(entry)
    subprocess.run(["xclip", "-selection", "clipboard"], input=value.encode(), check=True, timeout=5)
    key("ctrl+v")
    until("paste", lambda _: entry_value(entry) == value)
    key("Return")
    until("Angular addition", lambda nodes: label(nodes, value) and not entry_value(entry))

print("PASS Cyrillic input and Angular @for rows")
# The highest checkbox is the list master. Click the first individual row.
roles = {a.ROLE_CHECK_BOX, a.ROLE_TOGGLE_BUTTON}
if hasattr(a, "ROLE_SWITCH"):
    roles.add(a.ROLE_SWITCH)


def row_toggles(nodes):
    items = [n for n in nodes if n.getRole() in roles]
    return items if len(items) == 3 else None


toggles = until("three toggles", row_toggles)
toggles.sort(key=lambda n: n.queryComponent().getExtents(a.WINDOW_COORDS).y)
click(toggles[1])
find(a.ROLE_PUSH_BUTTON, "Clear completed")
click(find(a.ROLE_PUSH_BUTTON, "Active"))
until("active filter", lambda nodes: label(nodes, "Вторая") and not label(nodes, "Первая"))
click(find(a.ROLE_PUSH_BUTTON, "Completed"))
until("completed filter", lambda nodes: label(nodes, "Первая") and not label(nodes, "Вторая"))
click(find(a.ROLE_PUSH_BUTTON, "All"))
until("all filter", lambda nodes: label(nodes, "Первая") and label(nodes, "Вторая"))
click(find(a.ROLE_PUSH_BUTTON, "Clear completed"))
until("clear", lambda nodes: label(nodes, "Вторая") and not label(nodes, "Первая")
      and not any(n.name == "Clear completed" for n in nodes))
assert entry_value(entry) == ""
print("PASS checkbox, Angular Router links, clear and preserved entry")
key("alt+F4")
