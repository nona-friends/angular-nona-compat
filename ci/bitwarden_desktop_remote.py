"""GTK/X11 acceptance flow against the disposable Bitwarden test server."""
import subprocess

import pyatspi


def exercise(wait_for, visible, find, click, paste, test_password, xdo, wait_text):
    """Use bitwarden-desktop.py's PID-scoped AT-SPI helpers. Return locked."""
    timeout = 180
    note_name = "GTK test note"
    folder_name = "GTK projects"
    team_note = "GTK team note"
    send_name = "GTK test Send"
    # Only these synthetic, non-password controls may be read for equality.
    fixtures = {
        "Notes": "Synthetic GTK note body",
        "Team notes": "Synthetic GTK organization note body",
        "Send name": send_name,
        "Send text": "Synthetic GTK Send body",
    }

    def ready(name):
        # A control can be present but insensitive while the SDK is busy.
        return find(name, timeout=timeout)

    def text_matches(name, expected):
        for node in visible(name, pyatspi.ROLE_TEXT, sensitive=False):
            text = node.queryText()
            if text.getText(0, text.characterCount) == expected:
                return True
        return False

    def check_text(name, fixture=None):
        expected = fixtures[fixture or name]
        wait_for("synthetic contents in " + name, lambda: text_matches(name, expected))

    def fill(name, fixture=None):
        value = fixtures[fixture or name]
        click(name, pyatspi.ROLE_TEXT)
        wait_for("focus in " + name, lambda: any(
            node.getState().contains(pyatspi.STATE_FOCUSED)
            for node in visible(name, pyatspi.ROLE_TEXT)
        ))
        xdo("key", "ctrl+a")
        # Neither argv, the X clipboard nor a failure message receives the body.
        subprocess.run(["xdotool", "type", "--clearmodifiers", "--file", "-"],
                       input=value.encode("ascii"), check=True, timeout=8,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        check_text(name, fixture)

    def open_team_folder(*, create=False):
        click("Shared folders")
        if create:
            click("Create test team")
            find("Shared folder name", pyatspi.ROLE_TEXT, timeout=timeout)
            paste("Shared folder name", folder_name)
            click("Add shared folder")
        ready("Folder · " + folder_name)
        find("Organization", pyatspi.ROLE_COMBO_BOX)
        find("0 active" if create else "1 active", pyatspi.ROLE_LABEL, sensitive=False)
        click("Folder · " + folder_name)
        find("Shared folder", pyatspi.ROLE_COMBO_BOX)
        wait_text("Search vault", "")
        if create:
            find("No matching items.", pyatspi.ROLE_LABEL, sensitive=False)
        else:
            ready(team_note)
            ready("Assign collections")
        # Opening a shared folder clears the search. The personal note
        # should still be absent even though it exists in the same account.
        wait_for("personal note excluded from shared folder", lambda: next(
            visible(note_name, pyatspi.ROLE_PUSH_BUTTON, sensitive=False), None
        ) is None)

    def hidden():
        find("Show text")
        wait_for("hidden Send text to leave the accessible tree", lambda: next(
            visible("Send text", pyatspi.ROLE_TEXT, sensitive=False), None
        ) is None)

    def hide_by_default():
        label = "Hide text by default"
        roles = [pyatspi.ROLE_CHECK_BOX, pyatspi.ROLE_TOGGLE_BUTTON]
        if hasattr(pyatspi, "ROLE_SWITCH"):
            roles.append(pyatspi.ROLE_SWITCH)

        def toggle_role():
            for role in roles:
                if next(visible(label, role), None) is not None:
                    return role
            return None

        role = wait_for("Send visibility control", toggle_role)
        click(label, role)
        hidden()

    def check_send():
        ready(send_name)
        click(send_name)
        find("Edit Send")
        hidden()
        click("Show text")
        check_text("Send text")
        click("Hide text")
        hidden()
        click("Back to Sends")
        click("Back to vault")
        ready("Sync now")

    def lock():
        click("Lock vault")
        find("Test password", pyatspi.ROLE_PASSWORD_TEXT, timeout=timeout)
        find("Back to profiles", timeout=timeout)
        find("Sign in", sensitive=False, timeout=timeout)
        wait_for("locked vault controls", lambda: all(
            next(visible(name, pyatspi.ROLE_PUSH_BUTTON, sensitive=False), None) is None
            for name in ("Send", "Lock vault", "Sync now", "Shared folders", team_note, note_name)
        ))

    click("Register on test server")
    paste("Profile alias", "gtk-test")
    test_password("Test password")
    test_password("Confirm test password")
    click("Register and sign in")
    ready("Sync now")
    print("Verified test server registration in GTK")

    click("New item")
    click("Secure note")
    paste("Name", note_name)
    click("Show notes")
    fill("Notes")
    click("Save")
    ready("Sync now")
    click("Sync now")
    # The button may still be enabled on the pre-click frame. The parent
    # displays this acknowledgement only after a successful manual sync.
    find("Sync complete", pyatspi.ROLE_LABEL, sensitive=False, timeout=timeout)
    find("Search vault", pyatspi.ROLE_TEXT, timeout=timeout)
    paste("Search vault", note_name)
    ready(note_name)
    print("Verified secure note and manual sync in GTK")

    ready("Send")
    click("Send")
    ready("New text Send")
    click("New text Send")
    fill("Send name")
    fill("Send text")
    hide_by_default()
    click("Save Send")
    check_send()
    open_team_folder(create=True)
    click("New item")
    click("Secure note")
    find("Owned by Test team 1", pyatspi.ROLE_LABEL, sensitive=False)
    paste("Name", team_note)
    click("Show notes")
    fill("Notes", "Team notes")
    click("Save")
    ready(team_note)
    ready("Assign collections")
    print("Verified team, shared folder and organization note creation in GTK")
    lock()

    test_password("Test password")
    click("Sign in")
    ready("Sync now")
    find("Search vault", pyatspi.ROLE_TEXT, timeout=timeout)
    paste("Search vault", note_name)
    ready(note_name)
    click(note_name)
    click("Show notes")
    check_text("Notes")
    click("Cancel")
    open_team_folder()
    click(team_note)
    find("Owned by Test team 1", pyatspi.ROLE_LABEL, sensitive=False)
    click("Show notes")
    check_text("Notes", "Team notes")
    click("Cancel")
    print("Verified shared folder count, owner and organization note after sign-in")
    ready("Send")
    click("Send")
    check_send()
    lock()
    print("Verified secure note, hidden Send and final lock after signing in again")
