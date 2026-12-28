"""Exercise the visible GTK controls of the synthetic vault via X11 input."""
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time

import pyatspi
from gi.repository import GLib
from bitwarden_desktop_fields import ProfileCreation, click_point, effective_sensitive, require_fixture_field


pid = int(sys.argv[1])
window = sys.argv[2]
desktop = pyatspi.Registry.getDesktop(0)
phase = sys.argv[3]
UI_TIMEOUT = 50
SDK_TIMEOUT = 300


def walk(node):
    yield node
    for child in node:
        if child is not None:
            yield from walk(child)


def wait_for(description, condition, timeout=UI_TIMEOUT):
    deadline = time.monotonic() + timeout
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


def visible(name, role, *, sensitive=True, include_clipped=False):
    for app in desktop:
        if app.get_process_id() != pid:
            continue
        for node in walk(app):
            if node.getRole() != role or node.name != name:
                continue
            state = node.getState()
            if not include_clipped and not state.contains(pyatspi.STATE_SHOWING):
                continue
            if not sensitive or effective_sensitive(node, pyatspi) is True:
                yield node


def find(name, role=pyatspi.ROLE_PUSH_BUTTON, *, sensitive=True, timeout=UI_TIMEOUT):
    def unique():
        matches = list(visible(name, role, sensitive=sensitive))
        return matches[0] if len(matches) == 1 else None

    return wait_for(f"unique enabled control {name}", unique, timeout)


def create_offline_profile():
    # Each phase creates one synthetic account. Observe the fixed milestones
    # while the ELF is busy instead of querying a blocked GTK thread via AT-SPI.
    marks = Path(f"/receipts/profile-{phase}.log")
    ticks = os.sysconf("SC_CLK_TCK")
    state = ProfileCreation(SDK_TIMEOUT, print)

    def cpu_seconds():
        try:
            fields = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
            if fields[0] == "Z":
                raise AssertionError("Desktop exited during profile creation")
            return (int(fields[11]) + int(fields[12])) / ticks
        except (FileNotFoundError, ProcessLookupError):
            raise AssertionError("Desktop exited during profile creation") from None

    if marks.read_text():
        raise AssertionError("Unexpected profile creation before submit")
    start_cpu = cpu_seconds()
    start = click("Create profile")

    def saved():
        return state.observe(marks.read_text().splitlines(), time.monotonic() - start, cpu_seconds() - start_cpu)

    wait_for("offline SDK initialization and persistence", saved, SDK_TIMEOUT * 2 + 1)
    # A storage receipt alone cannot prove a working Angular or GTK view.
    find("Lock vault", timeout=UI_TIMEOUT)
    print("Verified enabled Lock vault after profile creation")


def disabled(name, reason=None):
    observed = []

    def unique_disabled():
        matches = list(visible(name, pyatspi.ROLE_PUSH_BUTTON, sensitive=False))
        observed[:] = [effective_sensitive(button, pyatspi) for button in matches]
        return observed == [False]

    try:
        wait_for("disabled " + name, unique_disabled)
    except AssertionError:
        print("Effective button states for", name, observed)
        if reason:
            raise AssertionError(reason)
        raise


def xdo(*args):
    subprocess.run(["xdotool", *map(str, args)], check=True, timeout=5)


def click(name, role=pyatspi.ROLE_PUSH_BUTTON, *, fully_visible=False):
    geometry = {}

    def center():
        matches = list(visible(name, role))
        geometry.clear()
        geometry["enabled_matches"] = len(matches)
        if len(matches) != 1:
            return None
        bounds = matches[0].queryComponent().getExtents(pyatspi.WINDOW_COORDS)
        width, height = window_size()
        geometry.update(rect=(bounds.x, bounds.y, bounds.width, bounds.height), window=(width, height))
        return click_point(bounds, width, height, fully_visible=fully_visible)

    try:
        point = wait_for(f"unique clickable control {name}", center)
    except AssertionError:
        print("Last target geometry", geometry)
        raise
    if fully_visible:
        print("Verified complete action inside window", geometry)
    submitted = time.monotonic()
    xdo("mousemove", "--window", window, *point, "click", 1)
    print("Clicked", name)
    return submitted


def wait_text(name, value):
    require_fixture_field(name)

    def matches():
        for field in visible(name, pyatspi.ROLE_TEXT):
            text = field.queryText()
            if text.getText(0, text.characterCount) == value:
                return True
        return False

    wait_for(f"committed input in {name}", matches)


def paste(name, value):
    require_fixture_field(name)
    click(name, pyatspi.ROLE_TEXT)
    wait_for(f"focus in {name}", lambda: any(
        node.getState().contains(pyatspi.STATE_FOCUSED)
        for node in visible(name, pyatspi.ROLE_TEXT)
    ))
    subprocess.run(["xclip", "-selection", "clipboard"], input=value.encode("utf-8"),
                   stdout=subprocess.DEVNULL, check=True, timeout=5)
    xdo("key", "ctrl+a", "ctrl+v")
    wait_text(name, value)


def window_size():
    geometry = subprocess.check_output(
        ["xdotool", "getwindowgeometry", "--shell", window], text=True, timeout=5)
    fields = dict(line.split("=", 1) for line in geometry.splitlines() if "=" in line)
    return int(fields["WIDTH"]), int(fields["HEIGHT"])


def wheel_down(anchor, steps):
    # The vault's outer column has 16 px left padding. Start from a first
    # column control to account for GTK decorations without guessing their size.
    # Keep this pointer off textviews, which own their own wheel events.
    bounds = anchor.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
    if bounds.x < 8 or bounds.height <= 0:
        raise AssertionError("Missing left gutter for scrolling")
    xdo("mousemove", "--window", window, bounds.x - 8, bounds.y + bounds.height // 2,
        "click", "--repeat", steps, 5)


def check_small_window_scroll():
    # All five Latin sample names contain this letter, so the page stays full.
    paste("Search vault", "a")
    find("Previous", sensitive=False)
    width, height = window_size()

    def showing(name):
        return next(visible(name, pyatspi.ROLE_PUSH_BUTTON, sensitive=False), None) is not None

    def search_visible(*, focused=False):
        return any(not focused or field.getState().contains(pyatspi.STATE_FOCUSED)
                   for field in visible("Search vault", pyatspi.ROLE_TEXT))

    try:
        xdo("windowsize", window, width, 260)
        wait_for("short window with pagination clipped", lambda:
                 search_visible() and showing("All items") and not showing("Previous")
                 and window_size()[1] < height)
        # Nona moves 48 logical pixels per wheel notch and clamps at the end.
        wheel_down(find("All items", sensitive=False), 8)
        wait_for("wheel reveals pagination and clips search", lambda:
                 showing("Previous") and not search_visible())
        xdo("key", "ctrl+f")
        wait_for("Ctrl+F reveals the clipped search control", lambda:
                 search_visible(focused=True) and not showing("Previous"))
        wait_text("Search vault", "a")
        # A page change must expose the new form's first row. Its actions
        # require another scroll. Never query the contents of editor fields.
        xdo("key", "ctrl+n")
        details = find("Details", sensitive=False)
        wait_for("editor actions clipped", lambda: not showing("Cancel"))
        wheel_down(details, 8)
        wait_for("wheel reveals editor actions", lambda:
                 showing("Cancel") and not showing("Details"))
        click("Cancel")
        wait_text("Search vault", "a")
        xdo("key", "ctrl+f")
    finally:
        xdo("windowsize", window, width, height)
    wait_for("restored full list and search focus", lambda:
             showing("All items") and showing("Previous") and search_visible(focused=True)
             and window_size() == (width, height))
    xdo("key", "Escape")
    wait_text("Search vault", "")
    print("Verified X11 wheel scrolling and Ctrl+F search recovery in a small window")


def check_navigation():
    # Use the unlocked offline list at its restored size. Keep the same query
    # throughout so filtering cannot account for a change in the layout.
    query = "GTK поиск"
    paste("Search vault", query)
    full_size = window_size()
    menu = ("All items", "Favorites", "Archive", "Trash", "Generator",
            "Folders", "Settings", "Switch account", "Import data", "Export vault")
    roles = {name: pyatspi.ROLE_PUSH_BUTTON for name in (*menu, "Hide navigation", "Show navigation", "Lock vault")}
    roles.update({"Vault": pyatspi.ROLE_HEADING, "Search vault": pyatspi.ROLE_TEXT})

    def layout(opened, original_x=None):
        toggle = "Hide navigation" if opened else "Show navigation"
        required = {toggle, "Lock vault", "Search vault"}
        if opened:
            required.update(("Vault", *menu))
        bounds = {}
        for app in desktop:
            if app.get_process_id() != pid:
                continue
            for node in walk(app):
                name = node.name
                if roles.get(name) != node.getRole():
                    continue
                # Even a disabled or clipped menu must leave the tree when hidden.
                if name not in required or name in bounds:
                    return False
                state = node.getState()
                if not state.contains(pyatspi.STATE_SHOWING):
                    return False
                if name in (toggle, "Lock vault", "Search vault") and not effective_sensitive(node, pyatspi):
                    return False
                box = node.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
                if (box.width <= 0 or box.height <= 0 or
                        not 0 <= box.x + box.width // 2 < full_size[0] or
                        not 0 <= box.y + box.height // 2 < full_size[1]):
                    return False
                bounds[name] = box
        if bounds.keys() != required or window_size() != full_size:
            return False
        search = bounds["Search vault"]
        header_bottom = max(bounds[label].y + bounds[label].height for label in (toggle, "Lock vault"))
        if search.y < header_bottom:
            return False
        if not opened:
            # The fixed-width label stays the same size. The field takes
            # the space released by the navigation column and its gap.
            return search.x if search.x < original_x and search.width > original_width else False
        heading = bounds["Vault"]
        rows = sorted((bounds[name] for name in menu), key=lambda box: box.y)
        right = max(box.x + box.width for box in [heading, *rows])
        if (heading.y < header_bottom or right > search.x or
                rows[0].y < heading.y + heading.height or
                any(a.y + a.height > b.y for a, b in zip(rows, rows[1:])) or
                max(row.x for row in rows) >= min(row.x + row.width for row in rows)):
            return False
        if original_x is not None and search.x != original_x:
            return False
        return search.x, right, search.width

    start, edge, original_width = wait_for("left navigation beside the vault search", lambda: layout(True))
    click("Hide navigation")
    hidden = wait_for("navigation removed and search shifted left", lambda: layout(False, start))
    wait_text("Search vault", query)
    click("Show navigation")
    restored, _, restored_width = wait_for("navigation and search position restored", lambda: layout(True, start))
    if restored_width != original_width:
        raise AssertionError("The restored search field changed width")
    wait_text("Search vault", query)
    click("Clear search")
    wait_text("Search vault", "")
    print(f"Verified X11 navigation right edge {edge}, search x {start} -> {hidden} -> {restored}, lock available")


def check_copy_actions():
    # The X server is private to this job. Never log the clipboard bytes.
    def synthetic_username():
        result = subprocess.run(
            ["xclip", "-selection", "clipboard", "-out", "-target", "UTF8_STRING"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=3)
        return result.returncode == 0 and result.stdout == b"alex@example.invalid"

    if synthetic_username():
        raise AssertionError("Unexpected initial selection")
    click("Copy from Mail")
    find("Copy from Mail", pyatspi.ROLE_HEADING, sensitive=False)
    if synthetic_username():
        raise AssertionError("Opening the field picker must not copy a field")
    click("Copy username")
    wait_for("synthetic username on the private clipboard", synthetic_username)
    print("Verified vault copy on private X11")

    click("Settings")
    paste("Search settings", "quick copy")
    click("Open quick copy")
    label = "Show quick copy actions in vault"
    roles = [pyatspi.ROLE_CHECK_BOX, pyatspi.ROLE_TOGGLE_BUTTON]
    if hasattr(pyatspi, "ROLE_SWITCH"):
        roles.append(pyatspi.ROLE_SWITCH)
    role = wait_for("quick copy toggle", lambda: next((
        r for r in roles if next(visible(label, r), None) is not None), None))
    click(label, role)
    click("Save settings")
    find("Copy username from Mail")
    find("Copy verification code from Mail", sensitive=False)
    click("Settings")
    click("General", pyatspi.ROLE_PUSH_BUTTON)
    click(label, role)
    click("Save settings")
    find("Copy from Mail")
    print("Verified saved quick copy actions on login rows")
    click("Mail")
    paste("Name", "Draft name")
    # Pasting replaced the selection with the disposable draft marker.
    if synthetic_username():
        raise AssertionError("Missing test selection before shortcut")
    xdo("key", "ctrl+u")
    wait_for("saved username from Ctrl+U", synthetic_username)
    find("Copied to the system clipboard. It is not cleared automatically.",
         pyatspi.ROLE_LABEL, sensitive=False)
    wait_text("Name", "Draft name")
    click("Cancel")
    find("Copy from Mail")
    print("Verified native Ctrl+U copies the saved username and retains the draft")


def check_filtered(name, count=1):
    heading = f"All items · {count} " + ("item" if count == 1 else "items")

    def filtered():
        # The requested item may already be present before the filter commits.
        if next(visible(heading, pyatspi.ROLE_HEADING, sensitive=False), None) is None:
            return False
        return len(list(visible(name, pyatspi.ROLE_PUSH_BUTTON))) == count
    wait_for("filtered results", filtered)
    print("Verified filtered result", name)


def type_masked(name, value, *, enter_after=None, append=False):
    def x11_id(*args):
        return int(subprocess.check_output(["xdotool", *args], timeout=5))

    def focused():
        fields = list(visible(name, pyatspi.ROLE_PASSWORD_TEXT))
        if len(fields) != 1 or not fields[0].getState().contains(pyatspi.STATE_FOCUSED):
            return False
        # XTEST sends keys to the server's actual keyboard focus. Require both
        # the PID-scoped accessible and the same active, focused X11 window.
        return (x11_id("getwindowpid", window) == pid
                and x11_id("getactivewindow") == int(window)
                and x11_id("getwindowfocus") == int(window))

    if not append:
        click(name, pyatspi.ROLE_PASSWORD_TEXT)
    wait_for("focused masked field in the test window", focused)
    # Synthetic input via stdin, never read a password control or put it on the clipboard.
    subprocess.run(["xdotool", "type", "--clearmodifiers", "--file", "-"],
                   input=value, check=True, timeout=8,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if enter_after is not None:
        find(enter_after)
        wait_for("masked field focus before Enter", focused)
        xdo("key", "Return")


def check_forms():
    # Only this SDK-free probe checks the length of a synthetic masked entry.
    # Never read the text, expose it on argv or include it in an assertion.
    partial, extra = b"12345", b"6"
    replacement, factor = b"147258", b"246810"
    field = "Verification code"
    submit = "Continue logging in"

    def length():
        node = find(field, pyatspi.ROLE_PASSWORD_TEXT)
        try:
            count = node.queryText().characterCount
        except (AttributeError, NotImplementedError, GLib.Error):
            return None
        return count if isinstance(count, int) and count >= 0 else None

    def removed(*names):
        wait_for("previous verification fields removed", lambda: all(
            next(visible(name, role, sensitive=False, include_clipped=True), None) is None
            for name in names for role in (pyatspi.ROLE_PASSWORD_TEXT, pyatspi.ROLE_TEXT)
        ))

    find("Verify your identity", pyatspi.ROLE_HEADING, sensitive=False)
    if length() not in (None, 0):
        raise AssertionError("Device verification must start empty")
    disabled(submit)
    type_masked(field, partial)
    if length() in (None, 0):
        # Some protected GTK entries suppress Text or always report zero.
        # Observe the validation boundary in both directions without submitting.
        type_masked(field, extra, append=True)
        find(submit)
        xdo("key", "BackSpace")
    else:
        wait_for("five synthetic characters committed", lambda: length() == 5)
    disabled(submit)
    print("Verified incomplete device input cannot submit")
    click("Resend code")
    find("Replacement ready", pyatspi.ROLE_LABEL, sensitive=False)
    disabled("Resend code")
    disabled(submit)
    wait_for("device entry cleared on resend", lambda: length() in (None, 0))
    # Do not select or delete existing text. The six-digit submission also
    # verifies the reset on platforms without accessible length information.
    type_masked(field, replacement, enter_after=submit)
    find("Authenticator code", pyatspi.ROLE_PASSWORD_TEXT)
    removed(field)
    disabled("Continue sign in")
    type_masked("Authenticator code", factor)
    click("Continue sign in")
    find("Export", pyatspi.ROLE_HEADING, sensitive=False)
    removed(field, "Authenticator code")
    print("Verified GTK resend, device form via Enter and Authenticator via button")
    disabled("Export")
    type_masked("File password", b"discardedDraft")
    click("Cancel")
    find("Reopen export")
    removed("File password", "Confirm file password")
    click("Reopen export")
    disabled("Export")
    synthetic = b"fixtureOnly783"
    type_masked("File password", synthetic)
    type_masked("Confirm file password", synthetic, enter_after="Export")
    find("Change master password", pyatspi.ROLE_HEADING, sensitive=False)
    removed("File password", "Confirm file password")
    print("Verified GTK export dialog cancellation and external submission via Enter")
    updated = b"updatedFixture456"
    type_masked("Current master password", synthetic)
    type_masked("New master password", updated)
    type_masked("Confirm new master password", updated, enter_after="Save master password")
    find("All four forms submitted", pyatspi.ROLE_LABEL, sensitive=False)
    removed("Current master password", "New master password", "Confirm new master password")
    print("Verified GTK master password form submission via Enter and removal of masked fields")


def test_password(name, *, for_export=False, second=False, pin=None):
    value = b"exportFixtureOnly562" if for_export else b"desktopFixtureOnly773"
    if pin is not None:
        value = pin
    type_masked(name, b"otherFixtureOnly428" if second else value)


def lock_to_pin():
    find("Search vault", pyatspi.ROLE_TEXT, timeout=SDK_TIMEOUT)
    find("Lock vault", timeout=SDK_TIMEOUT)
    xdo("key", "ctrl+l")
    find("Test PIN", pyatspi.ROLE_PASSWORD_TEXT, timeout=SDK_TIMEOUT)
    find("Unlock with PIN", sensitive=False)
    find("Use password")
    wait_for("locked vault to hide the list", lambda: next(
        visible("Search vault", pyatspi.ROLE_TEXT, sensitive=False, include_clipped=True), None
    ) is None)


def check_master_password_change():
    # The switcher forgot this profile, but its encrypted file must still open.
    click("otherfixture")
    test_password("Test password", second=True)
    click("Unlock")
    find("New item", timeout=SDK_TIMEOUT)
    click("New item")
    click("Secure note")
    # The shell checks both files for this plaintext. The first profile has two matches.
    marker = "Private native note"
    paste("Name", marker)
    click("Save")
    find("Search vault", pyatspi.ROLE_TEXT, timeout=SDK_TIMEOUT)
    click("Settings")
    click("Configure PIN")
    test_password("Test password", second=True)
    click("Verify password")
    find("New test PIN", pyatspi.ROLE_PASSWORD_TEXT, timeout=SDK_TIMEOUT)
    test_password("New test PIN", pin=secrets.token_hex(4).encode("ascii"))
    click("Set PIN")
    find("New item", timeout=SDK_TIMEOUT)
    click("Settings")
    find("Change PIN")
    click("Change master password")
    test_password("Current master password", second=True)
    replacement = secrets.token_hex(16).encode("ascii")
    type_masked("New master password", replacement)
    type_masked("Confirm new master password", replacement)
    click("Save master password")
    find("Test password", pyatspi.ROLE_PASSWORD_TEXT, timeout=SDK_TIMEOUT)
    find("Unlock", sensitive=False)
    for name, role in (("Test PIN", pyatspi.ROLE_PASSWORD_TEXT),
                       ("Test PIN", pyatspi.ROLE_TEXT),
                       ("Use PIN", pyatspi.ROLE_PUSH_BUTTON),
                       ("Unlock with PIN", pyatspi.ROLE_PUSH_BUTTON),
                       ("Search vault", pyatspi.ROLE_TEXT),
                       ("Save master password", pyatspi.ROLE_PUSH_BUTTON)):
        if next(visible(name, role, sensitive=False, include_clipped=True), None) is not None:
            raise AssertionError("Expected a password-only lock after changing the master password")
    test_password("Test password", second=True)
    click("Unlock")
    find("Unable to unlock this profile. Check the test password and local data.",
         pyatspi.ROLE_LABEL, sensitive=False, timeout=SDK_TIMEOUT)
    type_masked("Test password", replacement)
    del replacement
    click("Unlock")
    find("Search vault", pyatspi.ROLE_TEXT, timeout=SDK_TIMEOUT)
    paste("Search vault", marker)
    check_filtered(marker)
    click("Lock vault")
    find("Test password", pyatspi.ROLE_PASSWORD_TEXT, timeout=SDK_TIMEOUT)
    click("Back to profiles")
    find("x11fixture")
    find("otherfixture")
    print("Verified local master password change, PIN removal, old password rejection and saved note")


if phase == "form":
    check_forms()
    xdo("key", "alt+F4")
    sys.exit(0)

if phase in ("remote", "switch"):
    from bitwarden_desktop_remote import exercise
    exercise(wait_for, visible, find, click, paste, test_password, xdo, wait_text, type_masked, disabled,
             phase=phase, create_offline_profile=create_offline_profile)
    xdo("key", "alt+F4")
    sys.exit(0)

if phase == "reopen":
    click("x11fixture")
    test_password("Test password")
    find("Unlock")
    for name, role in (("Test PIN", pyatspi.ROLE_PASSWORD_TEXT),
                       ("Test PIN", pyatspi.ROLE_TEXT),
                       ("Use PIN", pyatspi.ROLE_PUSH_BUTTON),
                       ("Unlock with PIN", pyatspi.ROLE_PUSH_BUTTON)):
        if next(visible(name, role, sensitive=False), None) is not None:
            raise AssertionError("PIN unlock must not survive an ELF restart")
    click("Unlock")
    find("Lock vault", timeout=SDK_TIMEOUT)
    paste("Search vault", "Saved with PIN")
    check_filtered("Saved with PIN")
    print("Verified password-only unlock after restarting the ELF")
    paste("Search vault", "Private native note")
    check_filtered("Private native note")
    paste("Search vault", ">name:imported")
    check_filtered("Imported test note")
    click("Export vault")
    test_password("Test password")
    click("Verify password")
    find("Confirm file password", pyatspi.ROLE_PASSWORD_TEXT, timeout=SDK_TIMEOUT)
    find("Export", sensitive=False)
    assert not list(visible("Export", pyatspi.ROLE_PUSH_BUTTON))
    test_password("File password", for_export=True)
    test_password("Confirm file password", for_export=True)
    click("Export")
    find("Encrypted export saved", pyatspi.ROLE_HEADING, sensitive=False, timeout=SDK_TIMEOUT)
    click("Back to vault")
    click("Import data")
    click("Bitwarden encrypted JSON")
    click("Continue import")
    test_password("Export password", for_export=True)
    click("Preview backup")
    find("Confirm restore", timeout=SDK_TIMEOUT)
    click("Confirm restore")
    find("Search vault", pyatspi.ROLE_TEXT, timeout=SDK_TIMEOUT)
    paste("Search vault", "Private native note")
    check_filtered("Private native note", 2)
    print("Verified encrypted JSON export and confirmed restore in GTK")
    click("Switch account")
    click("Add account")
    find("Profile alias", pyatspi.ROLE_TEXT, timeout=SDK_TIMEOUT)
    paste("Profile alias", "otherfixture")
    test_password("Test password", second=True)
    test_password("Confirm test password", second=True)
    create_offline_profile()
    wait_text("Search vault", "")
    click("Switch account")
    find("OT", pyatspi.ROLE_LABEL, sensitive=False)
    find("X1", pyatspi.ROLE_LABEL, sensitive=False)
    click("Switch to x11fixture")
    find("Switch account", timeout=SDK_TIMEOUT)
    click("Switch account")
    click("Forget otherfixture")
    wait_for("removal from switcher", lambda: not list(
        visible("Switch to otherfixture", pyatspi.ROLE_PUSH_BUTTON, sensitive=False)
    ))
    wait_for("forgotten initials removed", lambda: not list(
        visible("OT", pyatspi.ROLE_LABEL, sensitive=False, include_clipped=True)
    ))
    find("X1", pyatspi.ROLE_LABEL, sensitive=False)
    print("Verified GTK initials for two offline accounts and removal")
    click("Cancel")
    test_password("Test password")
    click("Unlock")
    find("Lock vault", timeout=SDK_TIMEOUT)
    paste("Search vault", ">name:imported")
    check_filtered("Imported test note", 2)
    print("Verified local switch, lock and removal from the menu")
    click("Lock vault")
    find("Test password", pyatspi.ROLE_PASSWORD_TEXT)
    click("Back to profiles")
    find("x11fixture")
    find("otherfixture")
    print("Verified encrypted profile after ELF restart")
    check_master_password_change()
    xdo("key", "alt+F4")
    sys.exit(0)

def check_language():
    def pick(field, target, key):
        click(field, pyatspi.ROLE_COMBO_BOX)
        # Both endpoints have a middle option that is never selected.
        # Wait for the popup to open and close without reading any entry.
        find(target, pyatspi.ROLE_LABEL, sensitive=False)
        find("en - English", pyatspi.ROLE_LABEL, sensitive=False)
        xdo("key", key, "Return")
        wait_for("language popup closed", lambda:
                 next(visible("en - English", pyatspi.ROLE_LABEL, sensitive=False), None) is None)

    click("Settings")
    paste("Search settings", "language")
    pick("Language", "ru - русский", "End")
    click("Save settings")
    find("Пример хранилища · Все элементы", pyatspi.ROLE_HEADING, sensitive=False)
    wait_text("Поиск в хранилище", "Test native note")
    find("Test native note")
    click("Настройки")
    find("Безопасность", sensitive=False)
    paste("Поиск в настройках", "ЯЗЫК")
    find("Выбор языка")
    pick("Язык", "По умолчанию", "Home")
    click("Сохранить настройки")
    wait_text("Search vault", "Test native note")
    find("Test native note")
    print("Verified Desktop language selection and retained search across both locales")


def check_ssh_request():
    name = "GTK test key"
    command = "Test SSH request for " + name
    click("New item")
    click("SSH key")
    paste("Name", name)
    click("Generate SSH key")
    # Never reveal or inspect private key data. The replacement prompt
    # proves generation populated the draft before we cancel the change.
    click("Generate SSH key")
    find("Replace SSH key")
    click("Cancel")
    find("Generate SSH key")
    click("Save")
    paste("Search vault", name)
    check_filtered(name)
    click(command)
    find("Confirm SSH key usage", pyatspi.ROLE_HEADING, sensitive=False)
    find("Warning: Agent Forwarding", pyatspi.ROLE_HEADING, sensitive=False)
    wait_for("focus on Deny", lambda: any(
        button.getState().contains(pyatspi.STATE_FOCUSED)
        for button in visible("Deny", pyatspi.ROLE_PUSH_BUTTON)
    ))
    xdo("key", "Escape")
    find("Test request denied.", pyatspi.ROLE_LABEL, sensitive=False)
    click(command)
    click("Deny")
    find("Test request denied.", pyatspi.ROLE_LABEL, sensitive=False)
    click(command)
    find("Deny")
    click("Authorize")
    find("Test request authorized. Nothing was signed.", pyatspi.ROLE_LABEL, sensitive=False)
    wait_text("Search vault", name)
    print("Verified SSH generation, cancelled replacement and both test request decisions")


def check_connection_dialog():
    def open_dialog():
        click("Test connection", fully_visible=True)
        find("No")
        find("Yes")
        print("Verified both native connection choices")
        find("Nona fixture wants to connect to Bitwarden:", pyatspi.ROLE_HEADING, sensitive=False)

    open_dialog()
    wait_for("focus on No", lambda: any(
        button.getState().contains(pyatspi.STATE_FOCUSED)
        for button in visible("No", pyatspi.ROLE_PUSH_BUTTON)
    ))
    xdo("key", "Escape")
    find("Test connection denied.", pyatspi.ROLE_LABEL, sensitive=False)
    open_dialog()
    click("No")
    find("Test connection denied.", pyatspi.ROLE_LABEL, sensitive=False)
    open_dialog()
    click("Yes")
    find("Test connection approved once.", pyatspi.ROLE_LABEL, sensitive=False)
    print("Verified the in-process Desktop connection prompt and both decisions")


def check_passkey_dialogs():
    click("Test passkeys")
    click("App sign-in")
    find("Log in with passkey", pyatspi.ROLE_HEADING, sensitive=False)
    find("No passkeys found for this application.", pyatspi.ROLE_LABEL, sensitive=False)
    wait_for("focus on passkey dismissal", lambda: any(
        button.getState().contains(pyatspi.STATE_FOCUSED)
        for button in visible("Close", pyatspi.ROLE_PUSH_BUTTON)
    ))
    xdo("key", "Escape")
    click("App registration")
    find("Save passkey", pyatspi.ROLE_HEADING, sensitive=False)
    find("A passkey already exists for this application.", pyatspi.ROLE_LABEL, sensitive=False)
    click("× Close")
    for button, title in (("Vault sign-in", "Log in with passkey"), ("Vault registration", "Save passkey")):
        click(button)
        find(title, pyatspi.ROLE_HEADING, sensitive=False)
        find("Passkeys for vault.example.invalid can't be saved or used in Bitwarden.",
             pyatspi.ROLE_LABEL, sensitive=False)
        click("Close")
    click("Back to vault")
    find("Search vault", pyatspi.ROLE_TEXT)
    print("Verified sample passkey warnings, Escape and both dismissal buttons")


def check_generator_history():
    # Check role transitions and confirmation controls without reading the generated value.
    click("Generator history")
    field = "History password 1"
    find(field, pyatspi.ROLE_PASSWORD_TEXT, sensitive=False)
    click("Reveal password 1")
    find(field, pyatspi.ROLE_TEXT, sensitive=False)
    click("Hide password 1")
    find(field, pyatspi.ROLE_PASSWORD_TEXT, sensitive=False)
    click("Copy password 1")
    find("Copy once")
    click("Cancel")
    click("Clear history")
    click("Cancel")
    find(field, pyatspi.ROLE_PASSWORD_TEXT, sensitive=False)
    click("Clear history")
    click("Confirm clear")
    find("No generated values", pyatspi.ROLE_LABEL, sensitive=False)
    disabled("Clear history")
    click("Back to generator")
    find("Generated password", pyatspi.ROLE_PASSWORD_TEXT, sensitive=False)
    print("Verified native generator history masking, copy cancellation and clear")


def sample_session():
    find("Vault workspace", pyatspi.ROLE_HEADING, sensitive=False)
    click("Start sample session")
    check_small_window_scroll()
    check_copy_actions()
    check_connection_dialog()
    check_passkey_dialogs()
    click("Mail")
    find("Password", pyatspi.ROLE_PASSWORD_TEXT)
    click("Generate password")
    find("Generated password", pyatspi.ROLE_PASSWORD_TEXT, sensitive=False)
    check_generator_history()
    click("Use password")
    find("Password", pyatspi.ROLE_PASSWORD_TEXT)
    print("Verified protected AT-SPI PASSWORD_TEXT role")
    click("Cancel")
    find("Search vault", pyatspi.ROLE_TEXT)
    xdo("key", "ctrl+f")
    wait_for("Ctrl+F focuses the vault search", lambda: any(
        node.getState().contains(pyatspi.STATE_FOCUSED)
        for node in visible("Search vault", pyatspi.ROLE_TEXT)
    ))
    paste("Search vault", "кален")
    check_filtered("Календарь")
    xdo("key", "Escape")
    wait_text("Search vault", "")
    find("Mail")
    click("New item")
    click("Secure note")
    paste("Name", "Test native note")
    click("Save")
    paste("Search vault", "Test native note")
    check_filtered("Test native note")
    check_language()
    check_ssh_request()
    click("End session")
    find("Start sample session")
    print("Verified return to session start")


if phase == "sample":
    sample_session()
    xdo("key", "alt+F4")
    sys.exit(0)

if phase != "create":
    raise ValueError("Unknown Desktop test phase")

find("Vault workspace", pyatspi.ROLE_HEADING, sensitive=False)
click("Create test profile")
paste("Profile alias", "x11fixture")
test_password("Test password")
test_password("Confirm test password")
create_offline_profile()
check_navigation()
click("New item")
wait_for("list navigation controls removed from item creation", lambda: all(
    next(visible(name, pyatspi.ROLE_PUSH_BUTTON, sensitive=False, include_clipped=True), None) is None
    for name in ("Hide navigation", "Show navigation")
))
click("Secure note")
paste("Name", "Private native note")
click("Save")
find("Search vault", pyatspi.ROLE_TEXT, timeout=SDK_TIMEOUT)
paste("Search vault", "Private native note")
check_filtered("Private native note")
click("Import data")
paste("Search sources", "csv")
click("Bitwarden CSV")
click("Continue import")
click("Back to sources")
wait_text("Search sources", "csv")
click("Continue import")
click("Preview import")
click("Confirm import")
find("Search vault", pyatspi.ROLE_TEXT, timeout=SDK_TIMEOUT)
wait_text("Search vault", "Private native note")
paste("Search vault", ">name:imported")
check_filtered("Imported test note")
print("Verified CSV import and indexed search")
click("Settings")
find("Configure PIN")
find("Security", sensitive=False)
if list(visible("Security", pyatspi.ROLE_PUSH_BUTTON)) or list(visible("Items per page", pyatspi.ROLE_TEXT)):
    raise AssertionError("Expected Security as the only active settings page")
click("General")
find("Items per page", pyatspi.ROLE_TEXT)
print("Verified default Security settings and native navigation")
paste("Search settings", "lock minutes")
click("Open timeout")
find("Inactivity timeout preset", pyatspi.ROLE_COMBO_BOX)
paste("Inactivity timeout (minutes)", "1441")
disabled("Save settings")
paste("Inactivity timeout (minutes)", "5")
find("Save settings")
print("Verified timeout validation in the projected Desktop card")
click("Back to results")
wait_text("Search settings", "lock minutes")
click("Clear search")
click("Security")
click("Configure PIN")
test_password("Test password")
click("Verify password")
find("New test PIN", pyatspi.ROLE_PASSWORD_TEXT, timeout=SDK_TIMEOUT)
# Generate a fresh test PIN without writing it to disk, argv or the clipboard.
pin = secrets.token_hex(4).encode("ascii")
test_password("New test PIN", pin=pin)
click("Set PIN")
find("New item", timeout=SDK_TIMEOUT)
click("New item")
click("Secure note")
paste("Name", "Saved with PIN")
click("Save")
lock_to_pin()
test_password("Test PIN", pin=pin)
del pin
print("Submitted the complete PIN through native input")
find("Search vault", pyatspi.ROLE_TEXT, timeout=SDK_TIMEOUT)
paste("Search vault", "Saved with PIN")
check_filtered("Saved with PIN")
paste("Search vault", ">name:imported")
check_filtered("Imported test note")
lock_to_pin()
print("Verified PIN setup, Ctrl+L, unlock, imported note and final PIN lock")
xdo("key", "alt+F4")
