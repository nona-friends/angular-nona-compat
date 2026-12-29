"""Exercise cross-process X11 drops only in gtk.sh's isolated Xvfb session."""
import os
import queue
import select
import struct
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from itertools import count
from pathlib import Path

if not __debug__:
    sys.exit("The drop test requires Python assertions")

native = Path(os.environ.get("TEST_DROP_ELF", "/native"))
if not (os.environ.get("DISPLAY", "").startswith(":")
        and os.environ.get("GDK_BACKEND") == "x11"
        and Path(os.environ.get("XAUTHORITY", "")).match("xvfb-run.*/Xauthority")
        and native.is_absolute() and native.is_file()):
    sys.exit("Expected a native ELF and the isolated gtk.sh Xvfb display")

payloads = {"Text": "external-text", "URI": "urn:example:inert-drop"}


def peer(kind):
    import gi
    gi.require_version("Gtk", "4.0")
    gi.require_version("Gdk", "4.0")
    from gi.repository import Gdk, GLib, Gtk

    Gtk.init()

    def begin(source, drag, name):
        print("drag-begin", name)
        drag.connect("notify::selected-action", lambda d, _:
                     print("action", "COPY" if d.get_selected_action() == Gdk.DragAction.COPY
                           else int(d.get_selected_action())))
        drag.connect("drop-performed", lambda d: print("drop-performed"))

    def cancel(source, drag, reason):
        print("drag-cancel", "no-target" if reason == Gdk.DragCancelReason.NO_TARGET else reason)
        return True  # Suppress the failed-drop animation.

    window = Gtk.Window(title="Drop " + kind)
    window.set_decorated(False)
    if kind == "control":
        window.set_default_size(260, 60)
        window.set_child(Gtk.Entry())
    else:
        window.set_default_size(260, 120)
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, homogeneous=True)
        window.set_child(box)
        for name, value in payloads.items():
            label = Gtk.Label(label=name)
            source = Gtk.DragSource(actions=Gdk.DragAction.COPY)
            content = Gdk.ContentProvider.new_for_bytes(
                "text/plain;charset=utf-8", GLib.Bytes.new(value.encode()))
            if name == "URI":
                # Gtk.Entry consumes the text representation. Offer the same
                # inert identifier as a URI list too, without opening anything.
                uri = Gdk.ContentProvider.new_for_bytes(
                    "text/uri-list", GLib.Bytes.new((value + "\r\n").encode()))
                content = Gdk.ContentProvider.new_union([uri, content])
            source.set_content(content)
            source.connect("drag-begin", begin, name)
            source.connect("drag-cancel", cancel)
            source.connect("drag-end", lambda s, d, delete: print("drag-end", delete))
            label.add_controller(source)
            box.append(label)
    window.present()
    GLib.MainLoop().run()


if sys.argv[1] in ("source", "control"):
    peer(sys.argv[1])
    sys.exit(0)

import pyatspi as a
from gi.repository import GLib
from Xlib import X, display
from Xlib.ext import record

pid, wid = int(sys.argv[1]), sys.argv[2]
desktop = a.Registry.getDesktop(0)


def xdo(*args):
    return subprocess.check_output(["xdotool", *map(str, args)], timeout=5, text=True).strip()


@contextmanager
def companion(kind, y):
    # Separate GTK processes force actual Xdnd transfers even for the control.
    with subprocess.Popen([sys.executable, "-u", __file__, kind],
                          stdout=subprocess.PIPE, bufsize=0) as child:
        try:
            window = xdo("search", "--sync", "--onlyvisible", "--name", "^Drop " + kind + "$")
            assert int(xdo("getwindowpid", window)) == child.pid
            xdo("windowmove", window, 24, y)
            yield child, window
        finally:
            child.terminate()


@contextmanager
def confirmations():
    # An action change on the source can precede the new target's answer.
    # Observe SendEvent requests from just these three X clients. Retain only
    # matched XdndPosition / XdndStatus pairs, never selection data or input.
    admin, feed = display.Display(), display.Display()
    assert admin.has_extension("RECORD"), "Xvfb needs RECORD"
    position, status, copy = map(admin.intern_atom, ("XdndPosition", "XdndStatus", "XdndActionCopy"))
    mask = 0xffffffff ^ admin.display.info.resource_id_mask
    sender = int(source_id) & mask
    targets = {int(wid), int(control_id)}
    clients = [sender, *(window & mask for window in targets)]
    assert len(set(clients)) == 3
    context = admin.record_create_context(0, clients, [{
        "core_requests": (25, 25), "core_replies": (0, 0),  # X_SendEvent
        "ext_requests": (0, 0, 0, 0), "ext_replies": (0, 0, 0, 0),
        "delivered_events": (0, 0), "device_events": (0, 0), "errors": (0, 0),
        "client_started": False, "client_died": False,
    }])
    admin.sync()
    pending = {}
    replies = queue.Queue()

    def receive(reply):
        if reply.category == record.StartOfData:
            replies.put("ready")
        if reply.category != record.FromClient or reply.client_swapped:
            return
        # X11 wire format, fixed 12-byte SendEvent header + 32-byte event.
        # XdndStatus reverses the IPC window and target from XdndPosition.
        for request in struct.iter_unpack("=BBHIIBBH7I", reply.data):
            op, _, length, dest, _, event, fmt, _, window, atom, peer, bits, xy, _, action = request
            if (op, length, event & 127, fmt, dest) != (25, 11, X.ClientMessage, 32, window):
                continue
            if (atom == position and window in targets and reply.id_base == sender
                    and (peer & mask) == sender and action == copy):
                pending[peer, window] = (xy >> 16, xy & 0xffff)
            if atom == status and peer in targets and reply.id_base == (peer & mask):
                coords = pending.pop((window, peer), None)
                if coords is not None:
                    replies.put((window, peer, coords, bool(bits & 1), action))

    def listen():
        try:
            feed.record_enable_context(context, receive)
        except Exception as error:
            replies.put(error)

    def read(description, timeout):
        assert timeout > 0, ("Xdnd deadline", description)
        try:
            result = replies.get(timeout=timeout)
        except queue.Empty:
            raise AssertionError(("No Xdnd confirmation", description)) from None
        if isinstance(result, Exception):
            raise result
        return result

    def check(target, coords, accepted, ipc=None):
        deadline = time.monotonic() + 5
        while True:
            origin, recipient, at, ok, action = read((target, coords), deadline - time.monotonic())
            if recipient != int(target) or coords != at or (ipc is not None and origin != ipc):
                continue
            print("XdndStatus", origin, recipient, at, "COPY" if ok else "reject", flush=True)
            if accepted is not None:
                assert (ok, action) == (accepted, copy if accepted else 0), (recipient, at, ok, action)
            return origin

    thread = threading.Thread(target=listen, daemon=True)
    thread.start()
    try:
        assert read("RECORD start", 5) == "ready"
        yield check
    finally:
        admin.record_disable_context(context)
        admin.sync()
        thread.join(timeout=3)
        assert not thread.is_alive(), "X11 confirmation listener did not stop"
        admin.record_free_context(context)
        admin.close()
        feed.close()


def walk(node):
    yield node
    for child in node:
        if child is not None:
            yield from walk(child)


def until(description, check):
    deadline = time.monotonic() + 6
    while time.monotonic() < deadline:
        try:
            result = check()
            if result:
                return result
        except GLib.Error:
            pass  # A removed field can disappear during AT-SPI traversal.
        time.sleep(.03)
    raise AssertionError(description)


def find(owner, role, name=None):
    return until((owner, role, name), lambda: next((
        node for app in desktop if app.get_process_id() == owner for node in walk(app)
        if node.getRole() == role and (name is None or node.name == name)
        and node.getState().contains(a.STATE_SHOWING)), None))


def field_state(node):
    text = node.queryText()
    ranges = [tuple(text.getSelection(i)) for i in range(text.getNSelections())]
    return text.getText(0, text.characterCount), ranges, text.caretOffset


def pointer():
    fields = dict(line.split("=") for line in xdo("getmouselocation", "--shell").splitlines())
    return int(fields["X"]), int(fields["Y"])


def point(window, node, dx=0):
    box = node.queryComponent().getExtents(a.WINDOW_COORDS)
    assert box.width > 2 * abs(dx) and box.height > 0 and node.getState().contains(a.STATE_SENSITIVE)
    xdo("mousemove", "--window", window, box.x + box.width // 2 + dx, box.y + box.height // 2)
    location = pointer()
    assert (location[0] > 320) == (window == wid), (window, location)
    return location


def click(window, node):
    xdo("windowactivate", "--sync", window)
    point(window, node)
    xdo("click", 1)


def expect(event):
    assert select.select([source.stdout], [], [], 5)[0], "No source signal: " + event
    actual = source.stdout.readline().decode().strip()
    assert actual == event, (event, actual)
    print(actual, flush=True)


attempts = count(1)


def drag(name, target=None):
    # Use distinct drop coordinates so even a duplicate reply from a previous
    # pass over the same field cannot satisfy the next confirmation.
    dx = next(attempts)
    control_xy = point(control_id, control_entry, dx)
    destination = point(wid, target, dx) if target is not None else control_xy
    xdo("windowactivate", "--sync", source_id)
    x, y = point(source_id, find(source.pid, a.ROLE_LABEL, name))
    xdo("mousedown", 1)
    try:
        # GTK requires motion beyond the threshold after its minimum drag
        # interval. Keep moving inside the source until GTK signals drag-begin.
        deadline = time.monotonic() + 5
        offset = 32
        while not select.select([source.stdout], [], [], .025)[0]:
            assert time.monotonic() < deadline, "GTK never started a drag"
            xdo("mousemove", x + offset, y)
            offset = 80 - offset
        expect("drag-begin " + name)
        # Require a live accepting target on every path, then cross into
        # the protected field with the very same drag still in progress.
        approach = (control_xy[0] - 12, control_xy[1])
        xdo("mousemove", *approach)
        ipc = confirmed(control_id, approach, None)
        xdo("mousemove", *control_xy)
        confirmed(control_id, control_xy, True, ipc)
        expect("action COPY")
        if target is not None:
            approach = (destination[0] - 12, destination[1])
            xdo("mousemove", *approach)
            confirmed(wid, approach, False, ipc)
            xdo("mousemove", *destination)
            confirmed(wid, destination, False, ipc)
            expect("action 0")
        assert pointer() == destination
        print("Release", name, "at", destination, flush=True)
    finally:
        xdo("mouseup", 1)
    expect("drag-cancel no-target" if target is not None else "drop-performed")
    expect("drag-end False")


assert int(xdo("getwindowpid", wid)) == pid
assert Path(f"/proc/{pid}/exe").samefile(native)
xdo("windowsize", wid, 760, 620, "windowmove", wid, 350, 60)
with (companion("source", 60) as (source, source_id),
      companion("control", 270) as (control, control_id),
      confirmations() as confirmed):
    control_entry = find(control.pid, a.ROLE_TEXT)
    for name, value in payloads.items():
        click(control_id, control_entry)
        xdo("key", "ctrl+a", "BackSpace")
        until("empty control", lambda: field_state(control_entry)[0] == "")
        drag(name)
        until("control accepted " + name, lambda: field_state(control_entry)[0] == value)
        print("PASS plain Gtk.Entry accepted", name, flush=True)

    previous = None
    for status in ("Ready", "Replaced"):
        if previous is not None:
            click(wid, find(pid, a.ROLE_PUSH_BUTTON, "Replace field"))
        find(pid, a.ROLE_LABEL, status)
        entry = find(pid, a.ROLE_TEXT)
        assert entry != previous
        for name in payloads:
            click(wid, entry)
            xdo("key", "Home", "shift+Right", "shift+Right")
            until("selection in " + status, lambda: field_state(entry) == ("safe", [(0, 2)], 2))
            before = field_state(entry)
            drag(name, entry)
            assert find(pid, a.ROLE_TEXT) == entry
            assert field_state(entry) == before, (status, name, field_state(entry))
            find(pid, a.ROLE_LABEL, status)
            print("PASS Nona rejected", status, name, before, flush=True)
        previous = entry

    click(wid, entry)
    xdo("key", "ctrl+a")
    xdo("type", "typed")
    find(pid, a.ROLE_LABEL, "Input typed")
    assert field_state(entry)[0] == "typed"
    print("PASS normal typing after rejected drops", flush=True)
    xdo("key", "alt+F4")
