"""Exercise the installed Angular forms consumer on the private Xvfb display."""
import subprocess
import sys
import time

import pyatspi as at
from gi.repository import GLib

pid, window = map(int, sys.argv[1:])
desktop = at.Registry.getDesktop(0)


def xdo(*args):
    return subprocess.check_output(["xdotool", *map(str, args)], text=True, timeout=5).strip()


def walk(node):
    yield node
    for child in node:
        if child is not None:
            yield from walk(child)


def sensitive(node):
    # Nona sets sensitivity on a wrapper around the GTK entry.
    while node is not None and node.getRole() != at.ROLE_APPLICATION:
        state = node.getState()
        if state.contains(at.STATE_DEFUNCT):
            return None
        if not state.contains(at.STATE_SENSITIVE):
            return False
        node = node.parent
    return True


def find(name, role=at.ROLE_LABEL, *, enabled=None, focused=False, value=None):
    roles = role if isinstance(role, tuple) else (role,)
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        try:
            for app in desktop:
                if app.get_process_id() != pid:
                    continue
                for node in walk(app):
                    if node.getRole() not in roles or node.name != name:
                        continue
                    state = node.getState()
                    if not state.contains(at.STATE_SHOWING) or state.contains(at.STATE_DEFUNCT):
                        continue
                    if enabled is not None and sensitive(node) != enabled:
                        continue
                    if focused and not state.contains(at.STATE_FOCUSED):
                        continue
                    if value is not None:
                        assert role == at.ROLE_TEXT
                        content = node.queryText()
                        if content.getText(0, content.characterCount) != value:
                            continue
                    return node
        except GLib.Error:
            pass
        time.sleep(.05)
    raise AssertionError(f"Native form state missing for {name}, role={role}, enabled={enabled}, focused={focused}")


def click(name, role=at.ROLE_PUSH_BUTTON):
    node = find(name, role, enabled=True)
    b = node.queryComponent().getExtents(at.WINDOW_COORDS)
    assert b.width > 0 and b.height > 0
    assert int(xdo("getactivewindow")) == window
    xdo("mousemove", "--window", window, b.x + b.width // 2, b.y + b.height // 2, "click", 1)


def replace(name, text):
    click(name, at.ROLE_TEXT)
    find(name, at.ROLE_TEXT, focused=True)
    xdo("key", "ctrl+a")
    xdo("type", "--clearmodifiers", text)
    find(name, at.ROLE_TEXT, focused=True, value=text)


find("Saved 0", at.ROLE_HEADING)
find("Title", at.ROLE_TEXT, focused=True, value="Draft")
find("Title edits 0")
find("Title VALID")
replace("Title", "Server")
xdo("key", "Return")
find("Saved 1 | Server | Sam | Guest | off", at.ROLE_HEADING)
replace("Reviewer", "Mina")
find("Reviewer Sam untouched")
replace("Alias", "Pilot")
find("Reviewer Mina touched")
find("Alias Pilot")
toggle_roles = (at.ROLE_CHECK_BOX, at.ROLE_TOGGLE_BUTTON)
if hasattr(at, "ROLE_SWITCH"):
    toggle_roles += (at.ROLE_SWITCH,)
click("Notify", toggle_roles)
find("Notify on")
click("Save")
find("Saved 2 | Server | Mina | Pilot | on", at.ROLE_HEADING)
print("PASS native Enter, update on blur, NgModel and checkbox submission")
click("Set title")
find("Title", at.ROLE_TEXT, value="Preset")
click("Disable title")
find("Title DISABLED")
find("Title", at.ROLE_TEXT, enabled=False)
click("Enable title")
find("Title VALID")
find("Title", at.ROLE_TEXT, enabled=True)
click("Reset")
find("Title INVALID")
find("Title", at.ROLE_TEXT, value="")
find("Save", at.ROLE_PUSH_BUTTON, enabled=False)
find("Reviewer Sam untouched")
find("Alias Guest")
find("Notify off")
print("PASS native write, disabled state, reset and validation")
