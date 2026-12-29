"""Drive the compiled Angular applications through GTK accessibility and X11."""
import re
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
                result = inspect(showing)
                if result:
                    return result
                last = [(n.getRoleName(), n.name) for n in showing]
        except GLib.Error:
            pass  # A widget may have been replaced during traversal.
        time.sleep(.05)
    raise AssertionError((description, last))


def find(role, name=None):
    return until((role, name), lambda nodes: next((n for n in nodes if n.getRole() == role
                                                  and (name is None or n.name == name)), None))


def sensitive(node):
    # Nona 0.38 disables the clipping container. AT-SPI reports the
    # button's own state separately, even with an insensitive ancestor.
    while node is not None:
        if not node.getState().contains(a.STATE_SENSITIVE):
            return False
        if node.getRole() == a.ROLE_FRAME:
            return True
        node = node.parent
    raise AssertionError("Control disconnected from the GTK window")


def click(node, dx=0, *, enabled=True):
    box = node.queryComponent().getExtents(a.WINDOW_COORDS)
    assert box.width > 0 and box.height > 0
    assert sensitive(node) == enabled
    assert abs(dx) < box.width / 2
    x = box.x + box.width // 2 + dx
    subprocess.run(["xdotool", "mousemove", "--window", wid, str(x),
                    str(box.y + box.height // 2), "click", "1"], timeout=5, check=True)
    return x


def key(name):
    subprocess.run(["xdotool", "key", name], timeout=5, check=True)


def entry_value(node):
    text = node.queryText()
    return text.getText(0, text.characterCount)


def label(nodes, name):
    return any(n.getRole() == a.ROLE_LABEL and n.name.strip() == name for n in nodes)


if sys.argv[3] == "host-values":
    find(a.ROLE_LABEL, "Ready ru-RU desktop")
    click(find(a.ROLE_PUSH_BUTTON, "Check providers"))
    find(a.ROLE_LABEL, "Clicked ru-RU desktop")
    print("PASS original platform helper, native providers and runtime message locale")
    key("alt+F4")
    sys.exit(0)

def check_activation():
    find(a.ROLE_LABEL, "Active")
    # Keep the Angular window mapped so AT-SPI can observe both transitions.
    with subprocess.Popen(["xmessage", "-title", "Focus peer", "Switch windows"]) as peer:
        try:
            other = subprocess.check_output(
                ["xdotool", "search", "--sync", "--onlyvisible", "--name", "^Focus peer$"],
                text=True, timeout=5).splitlines()[0]
            subprocess.run(["xdotool", "windowactivate", "--sync", other], check=True, timeout=5)
            find(a.ROLE_LABEL, "Inactive")
            subprocess.run(["xdotool", "windowactivate", "--sync", wid], check=True, timeout=5)
            find(a.ROLE_LABEL, "Active")
        finally:
            peer.terminate()
    print("PASS GTK window activation and deactivation", flush=True)


if sys.argv[3] == "guards":
    find(a.ROLE_LABEL, "Ready")
    check_activation()
    entry = find(a.ROLE_TEXT)
    click(entry)
    def selected(nodes):
        text = entry.queryText()
        return (entry.getState().contains(a.STATE_FOCUSED) and text.getNSelections() == 1
                and tuple(text.getSelection(0)) == (0, text.characterCount)
                and entry_value(entry) == "gen")

    for query, expected in (("gen", "Generator / Key generator / Tools"), ("zzz", "No matches")):
        if query == "zzz":
            click(find(a.ROLE_PUSH_BUTTON, "Select search"))
            until("selection from a different control", selected)
            key("Home")
            until("collapsed", lambda _: entry.queryText().getNSelections() == 0)
            key("F6")
            until("repeat selection on the active input", selected)
            key("F7")
            until("retained selection", lambda nodes: label(nodes, "Neighbor 1") and selected(nodes))
            print("PASS GTK input selection and neighboring change", flush=True)
            key("F8")
            other = until("mounted leading field", lambda nodes: next((
                n for n in nodes if n.getRole() == a.ROLE_TEXT and entry_value(n) == "Сосед"), None))
            key("Home")
            until("collapsed after insertion", lambda _: entry.queryText().getNSelections() == 0)
            key("F6")
            until("select the second retained entry", selected)
            assert other.queryText().getNSelections() == 0
            print("PASS GTK selection after inserting a preceding field", flush=True)
        subprocess.run(["xdotool", "type", query], check=True, timeout=5)
        until(expected, lambda nodes: entry_value(entry) == query and label(nodes, expected))
        print("PASS GTK input guards", expected, flush=True)
    assert entry_value(other) == "Сосед"
    click(find(a.ROLE_PUSH_BUTTON, "Clear"))
    until("clear", lambda nodes: entry_value(entry) == "" and label(nodes, "Ready"))
    click(entry)
    for button_name in ("Clear", "Remove row"):
        key("Tab")
        until("focus " + button_name, lambda nodes: any(
            n.getRole() == a.ROLE_PUSH_BUTTON and n.name == button_name
            and n.getState().contains(a.STATE_FOCUSED) for n in nodes))
    key("Return")
    until("restored", lambda nodes: label(nodes, "Restored") and not any(
        n.getRole() == a.ROLE_PUSH_BUTTON and n.name == "Remove row" for n in nodes))
    # No click. The renderer must have returned native keyboard focus to the field.
    subprocess.run(["xdotool", "type", "gen"], check=True, timeout=5)
    until("restored input", lambda nodes: entry_value(entry) == "gen"
          and label(nodes, "Generator / Key generator / Tools"))
    print("PASS GTK keyboard input after deleting a focused row", flush=True)
    key("alt+F4")
    sys.exit(0)


if sys.argv[3] == "animations":
    find(a.ROLE_LABEL, "Ready")
    for expected in ("bright 240ms 1 / 1", "dim 240ms 2 / 2"):
        click(find(a.ROLE_PUSH_BUTTON, "Toggle"))
        until(expected, lambda nodes: label(nodes, "Fade") and label(nodes, expected))
        print("PASS GTK animation events", expected, flush=True)
    with open("/receipts/events.log", encoding="utf-8") as events:
        assert "PASS animations destroy" not in events.read()
    key("alt+F4")
    sys.exit(0)


if sys.argv[3] == "builtins":
    find(a.ROLE_LABEL, "Ready")
    click(find(a.ROLE_PUSH_BUTTON, "Run"))
    expected = "Привет / note.txt / /sample / 1"
    until(expected, lambda nodes: label(nodes, expected) and not label(nodes, "Ready"))
    print("PASS GTK builtins", expected, flush=True)
    key("alt+F4")
    sys.exit(0)


if sys.argv[3] == "query":
    def press(name):
        click(find(a.ROLE_PUSH_BUTTON, name))

    def measure(count, size):
        width = r"[1-9]\d*" if count else "0"
        pattern = re.compile(f"Rows {count} size {size} saved 2 width {width}")
        press("Measure")
        result = until(pattern.pattern, lambda nodes: next((n.name.strip() for n in nodes
                       if n.getRole() == a.ROLE_LABEL and pattern.fullmatch(n.name.strip())), None))
        print("PASS GTK", result, flush=True)

    find(a.ROLE_LABEL, "Ready")
    find(a.ROLE_LABEL, "Row A")
    find(a.ROLE_LABEL, "Row B")
    measure(2, 43)
    press("Grow")
    find(a.ROLE_LABEL, "Row A tall")
    measure(2, 61)
    press("Remove first")
    until("second row only", lambda nodes: label(nodes, "Row B") and not label(nodes, "Row A tall"))
    measure(1, 43)
    press("Remove first")
    until("empty list", lambda nodes: label(nodes, "Empty list") and not label(nodes, "Row B"))
    measure(0, 43)
    key("alt+F4")
    sys.exit(0)


if sys.argv[3] in ("target", "target-packaged"):
    packaging = "true/true/true" if sys.argv[3] == "target-packaged" else "false/false/false"

    def startup(nodes):
        if not (label(nodes, "Device 8 / Linux 8") and
                label(nodes, "Mac App Store false / Windows portable false") and
                label(nodes, "Release " + version) and
                label(nodes, "Package " + packaging) and
                label(nodes, expected) and not label(nodes, absent)):
            return None
        return next((n for n in nodes if n.getRole() == a.ROLE_PUSH_BUTTON
                     and n.name == "Check description"), None)

    version = "Unknown"
    expected, absent = "Pending", "runInBackgroundDesc"
    click(until("Linux startup options", startup))
    expected, absent = absent, expected
    version = "2026.12.0"
    until("Linux description key and packaged version", startup)
    print("PASS GTK Linux device, packaging", packaging, expected, "and release", version, flush=True)
    key("alt+F4")
    sys.exit(0)


if sys.argv[3] == "media":
    check_activation()
    find(a.ROLE_LABEL, "Key none")
    click(find(a.ROLE_PUSH_BUTTON, "Retained"))
    key("Escape")
    find(a.ROLE_LABEL, "Key Escape")
    print("PASS GTK RxJS document keyup", flush=True)

    def responsive(nodes):
        if not label(nodes, measure) or not label(nodes, size):
            return None
        if not label(nodes, expected) or not label(nodes, active) or label(nodes, inactive):
            return None
        return next((n for n in nodes if n.getRole() == a.ROLE_PUSH_BUTTON
                     and n.name == "Retained"), None)

    for width, expected, wide in [(None, "Compact 0", False), (880, "Wide 1", True),
                                  (670, "Compact 2", False), (730, "Compact 2", False),
                                  (810, "Wide 3", True)]:
        size = "Small" if width is None or width < 681 else "Large"
        active, inactive = ("Wide rules", "Narrow rules") if wide else ("Narrow rules", "Wide rules")
        if width is not None:
            subprocess.run(["xdotool", "windowsize", "--sync", wid, str(width), "610"],
                           check=True, timeout=5)
        measure = "Size 14 / 27" if wide else "Size 14 / 21"
        until((active, expected, measure, size), responsive)
        print("PASS GTK", expected, active, measure, size, flush=True)
    key("alt+F4")
    sys.exit(0)


if sys.argv[3] in ("major", "zone-major"):
    zoned = sys.argv[3] == "zone-major"

    def counter(nodes):
        if not label(nodes, expected):
            return None
        return next((n for n in nodes if n.getRole() == a.ROLE_PUSH_BUTTON
                     and n.name == count), None)

    for value in range(3):
        count = f"Count {value}"
        expected = f"Promise {value} / Timer {value}" if zoned else f"Double {value * 2}"
        button = until((count, expected), counter)
        print("PASS GTK", count, expected, flush=True)
        if value < 2:
            click(button)
    with open("/receipts/events.log", encoding="utf-8") as events:
        marker = "PASS zone major destroy" if zoned else "PASS workspace destroy"
        assert marker not in events.read()
    key("alt+F4")
    sys.exit(0)


if sys.argv[3] == "lookup":
    # Read the control and the label confirming the previous action in
    # one AT-SPI traversal. Each transition still needs a fresh snapshot.
    def button_when(name, ready):
        return until(name, lambda nodes: ready(nodes) and next((
            n for n in nodes if n.getRole() == a.ROLE_PUSH_BUTTON and n.name == name), None))

    add = button_when("Add field", lambda nodes: label(nodes, "Ready"))

    def revealed(nodes):
        if not label(nodes, "Focused") or not label(nodes, "Scroll " + str(2 * iteration + 1)):
            return None
        first = next((n for n in nodes if n.getRole() == a.ROLE_PUSH_BUTTON and n.name == "Disabled"), None)
        active = next((n for n in nodes if n.getRole() == a.ROLE_TEXT and
                       n.getState().contains(a.STATE_FOCUSED)), None)
        if first is None or active is None or sensitive(first) or not sensitive(active):
            return None
        top = first.queryComponent().getExtents(a.WINDOW_COORDS)
        bottom = active.queryComponent().getExtents(a.WINDOW_COORDS)
        # The content surface is 640 logical pixels tall. The two controls
        # span the row. Allow the native top inset reported by AT-SPI.
        center = (top.y + bottom.y + bottom.height) / 2
        if 288 <= center <= 352 and top.height > 0 and bottom.height > 0 and top.y < bottom.y:
            return center, first, active

    for iteration in range(2):
        click(add)
        center, disabled, entry = until("original reveal, scroll event and native focus", revealed)
        print("PASS GTK row center", center, flush=True)
        key("x")
        until("keyboard input at the revealed field", lambda nodes:
              entry.getState().contains(a.STATE_FOCUSED) and entry_value(entry) == "x"
              and label(nodes, "Focused") and label(nodes, "Scroll " + str(2 * iteration + 1)))
        # A click outside the entry can blur it. The disabled control must
        # never receive focus or activate. An activation latches a failure
        # label that survives the following enabled Remove field click.
        click(disabled, enabled=False)
        toggle = button_when("Toggle lock", lambda nodes:
              not disabled.getState().contains(a.STATE_FOCUSED) and entry_value(entry) == "x"
              and label(nodes, "Focused") and label(nodes, "Scroll " + str(2 * iteration + 1)))
        locked_y = toggle.queryComponent().getExtents(a.WINDOW_COORDS).y
        click(toggle)
        find(a.ROLE_LABEL, "Locked")
        subprocess.run(["xdotool", "click", "5"], timeout=5, check=True)
        # Wait for another application action, then verify both the actual
        # position and the Angular event count across the locked wheel input.
        click(toggle)
        remove = button_when("Remove field", lambda nodes:
              label(nodes, "Unlocked") and label(nodes, "Scroll " + str(2 * iteration + 1)))
        assert toggle.queryComponent().getExtents(a.WINDOW_COORDS).y == locked_y
        print("PASS GTK preserved background scroll", flush=True)
        click(remove)
        check = button_when("Check missing", lambda nodes: label(nodes, "Removed") and
              label(nodes, "Scroll " + str(2 * iteration + 2)) and
              not any(n.getRole() == a.ROLE_TEXT for n in nodes))
        print("PASS GTK keyboard input and disabled click", iteration + 1, flush=True)
        click(check)
        add = button_when("Add field", lambda nodes: label(nodes, "Missing"))
        print("PASS upstream waitForElement, GTK focus, removal and timeout", iteration + 1)
    click(add)
    toggle = button_when("Toggle lock", lambda nodes: label(nodes, "Scroll 5") and label(nodes, "Focused"))
    click(toggle)
    find(a.ROLE_LABEL, "Locked")
    click(toggle)
    find(a.ROLE_LABEL, "Unlocked")
    top = toggle.queryComponent().getExtents(a.WINDOW_COORDS).y
    subprocess.run(["xdotool", "click", "5"], timeout=5, check=True)
    until("wheel after unlock", lambda nodes: toggle.queryComponent().getExtents(a.WINDOW_COORDS).y < top
          and any(n.getRole() == a.ROLE_LABEL and re.fullmatch(r"Scroll \d+", n.name)
                  and int(n.name.split()[1]) > 5 for n in nodes))
    print("PASS GTK wheel scroll after unlock", flush=True)
    key("alt+F4")
    sys.exit(0)

if sys.argv[3] == "zone":
    find(a.ROLE_LABEL, "In zone true")

    def size(nodes):
        for n in nodes:
            if n.getRole() == a.ROLE_LABEL:
                match = re.fullmatch(r"Size (\d+)x(\d+) / (\d+) / (\d+) / (\d+)", n.name.strip())
                if match:
                    return tuple(map(int, match.groups()))

    # GTK decorations can differ from the X11 frame. Compare changes in
    # logical client bounds and listener counts, not outer pixel sizes.
    def changed(nodes):
        value = size(nodes)
        if value and value[2] == value[3] and value[2] > old[2] and value[4] == 1:
            if (value[0] - old[0]) * direction > 24 and (value[1] - old[1]) * direction > 24:
                return value

    old = until("initial viewport", size)
    for width, height, direction in [(840, 770, 1), (680, 550, -1)]:
        subprocess.run(["xdotool", "windowsize", "--sync", wid, str(width), str(height)],
                       timeout=5, check=True)
        old = until("native resize and listener agreement", changed)
        print("PASS GTK resize", old)
    def press_x(nodes):
        for n in nodes:
            if n.getRole() == a.ROLE_LABEL:
                match = re.fullmatch(r"Point 0,1,([0-9.]+),[0-9.]+,false,false", n.name.strip())
                if match:
                    return float(match.group(1))

    points = []
    for count, offset in enumerate((-8, 8)):
        x = click(find(a.ROLE_PUSH_BUTTON, f"Count {count}"), offset)
        button = find(a.ROLE_PUSH_BUTTON, f"Count {count + 1}")
        if not button.getState().contains(a.STATE_FOCUSED):
            button.queryComponent().grabFocus()
        until("button has focus", lambda nodes: any(n.getRole() == a.ROLE_PUSH_BUTTON and
              n.getState().contains(a.STATE_FOCUSED) for n in nodes))
        key("Escape")
        expected = "Events " + " / ".join([str(count + 1)] * 5)
        until("native mouse and document key release", lambda nodes: label(nodes, expected))
        points.append((x, until("primary mouse coordinates", press_x)))
        print("PASS GTK control mouse, window and document events", expected)
    # Window decorations may shift the origin. Compare displacements.
    dx = points[1][0] - points[0][0]
    assert dx > 8 and abs(points[1][1] - points[0][1] - dx) <= 1, points
    print("PASS GTK horizontal mouse displacement", points)
    print("PASS zone.js NgModule, two clicks and ordinary field updates after Promise and timer")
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
