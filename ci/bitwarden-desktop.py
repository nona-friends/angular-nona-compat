"""Exercise the visible GTK controls of the synthetic vault via X11 input."""
import subprocess
import sys
import time

import pyatspi
from gi.repository import GLib


pid = int(sys.argv[1])
window = sys.argv[2]
desktop = pyatspi.Registry.getDesktop(0)


def walk(node):
    yield node
    for child in node:
        if child is not None:
            yield from walk(child)


def wait_for(description, condition):
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        try:
            result = condition()
            # AT-SPI leaf objects may have length zero even when present.
            if result is not None and result is not False:
                return result
        except GLib.Error:
            # GTK may detach an accessible during a view change.
            pass
        time.sleep(0.05)
    raise AssertionError(f"Timed out waiting for {description}")


def visible(name, role, *, sensitive=True):
    for app in desktop:
        if app.get_process_id() != pid:
            continue
        for node in walk(app):
            if node.getRole() != role or node.name != name:
                continue
            state = node.getState()
            if not state.contains(pyatspi.STATE_SHOWING):
                continue
            if not sensitive or state.contains(pyatspi.STATE_SENSITIVE):
                yield node


def find(name, role=pyatspi.ROLE_PUSH_BUTTON, *, sensitive=True):
    def unique():
        matches = list(visible(name, role, sensitive=sensitive))
        return matches[0] if len(matches) == 1 else None

    return wait_for(f"unique enabled control {name}", unique)


def xdo(*args):
    subprocess.run(["xdotool", *map(str, args)], check=True, timeout=5)


def click(name, role=pyatspi.ROLE_PUSH_BUTTON):
    node = find(name, role)
    bounds = node.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
    if bounds.width <= 0 or bounds.height <= 0:
        raise AssertionError(f"Invalid control bounds for {name}")
    xdo("mousemove", "--window", window, bounds.x + bounds.width // 2,
        bounds.y + bounds.height // 2, "click", 1)
    print("Clicked", name)


def wait_text(name, value):
    if name not in ("Name", "Search vault"):
        raise AssertionError("Only synthetic name and search fields may be read")

    def matches():
        for field in visible(name, pyatspi.ROLE_TEXT):
            text = field.queryText()
            if text.getText(0, text.characterCount) == value:
                return True
        return False

    wait_for(f"committed input in {name}", matches)


def paste(name, value):
    click(name, pyatspi.ROLE_TEXT)
    wait_for(f"focus in {name}", lambda: any(
        node.getState().contains(pyatspi.STATE_FOCUSED)
        for node in visible(name, pyatspi.ROLE_TEXT)
    ))
    subprocess.run(["xclip", "-selection", "clipboard"], input=value.encode("utf-8"),
                   stdout=subprocess.DEVNULL, check=True, timeout=5)
    xdo("key", "ctrl+a", "ctrl+v")
    wait_text(name, value)


def check_filtered(name):
    def filtered():
        if next(visible("Mail", pyatspi.ROLE_PUSH_BUTTON, sensitive=False), None) is not None:
            return False
        return len(list(visible(name, pyatspi.ROLE_PUSH_BUTTON))) == 1
    wait_for("filtered results", filtered)
    print("Verified filtered result", name)


click("Start sample session")
click("Mail")
find("Password", pyatspi.ROLE_PASSWORD_TEXT)
click("Generate password")
find("Generated password", pyatspi.ROLE_PASSWORD_TEXT, sensitive=False)
click("Use password")
find("Password", pyatspi.ROLE_PASSWORD_TEXT)
print("Verified protected AT-SPI PASSWORD_TEXT role")
click("Cancel")
paste("Search vault", "кален")
check_filtered("Календарь")
click("Clear search")
wait_text("Search vault", "")
find("Mail")
click("New item")
click("Secure note")
paste("Name", "Test native note")
click("Save")
paste("Search vault", "Test native note")
check_filtered("Test native note")
click("End session")
find("Start sample session")
print("Verified return to session start")
xdo("key", "alt+F4")
