"""GTK/X11 acceptance flow against two disposable Bitwarden test servers."""
import os
import subprocess
import time
from pathlib import Path

import pyatspi

from bitwarden_desktop_fields import RegistrationProgress


def exercise(wait_for, visible, find, click, paste, test_password, xdo, wait_text, type_masked, disabled,
             *, phase, create_offline_profile):
    """Use bitwarden-desktop.py's PID-scoped AT-SPI helpers. Finish at the profile list."""
    if phase not in ("remote", "switch"):
        raise ValueError("Invalid loopback suite")
    timeout = 300
    hosts = {
        "A": "127.0.0.1:" + os.environ["NONA_BITWARDEN_TEST_PORT"],
        "B": "127.0.0.1:" + os.environ["NONA_BITWARDEN_TEST_ALT_PORT"],
    }
    if hosts["A"] == hosts["B"]:
        raise AssertionError("The GTK environment test requires two different fixtures")
    note_name = "GTK test note"
    folder_name = "GTK projects"
    team_note = "GTK team note"
    imported_note = "Imported test note"
    managed_note = "GTK managed note"
    send_name = "GTK test Send"
    # Keep the fixture off the call site so even a traceback omits the input.
    device_code = b"369258"
    replacement_code = b"147258"
    authenticator_code = b"246810"
    # Only these synthetic, non-password controls may be read for equality.
    fixtures = {
        "Registration alias": "gtk-test",
        "Profile alias": "gtk-test",
        "Hint account alias": "gtk-test",
        "Notes": "Synthetic GTK note body",
        "Team notes": "Synthetic GTK organization note body",
        "CSV notes": "Synthetic CSV entry",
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

    def fixed_environment(prefix, server):
        wait_for("expected read-only test environment", lambda: next(
            visible(prefix + hosts[server], pyatspi.ROLE_LABEL, sensitive=False), None
        ) is not None and next(visible("Test environment", pyatspi.ROLE_COMBO_BOX,
                                      sensitive=False, include_clipped=True), None) is None)

    def switch_environment(server, field):
        # The popup belongs to GTK. Wait for the other option, which cannot
        # be the label of the closed dropdown, before sending native keys.
        check_text(field)
        click("Test environment", pyatspi.ROLE_COMBO_BOX)
        option = f"Local {server} · {hosts[server]}"
        wait_for("target in environment popup", lambda: next(
            visible(option, pyatspi.ROLE_LABEL, sensitive=False), None
        ) is not None)
        xdo("key", "Down" if server == "B" else "Up", "Return")
        # The projected form and dropdown are replaced as one unit. Never
        # reuse pre-change AT-SPI objects or accept a disappearing field.
        wait_for("empty alias on the new form", lambda: text_matches(field, ""))
        find(field, pyatspi.ROLE_TEXT)
        find("Test environment", pyatspi.ROLE_COMBO_BOX)

    def check_environment_switching():
        # A valid synthetic draft makes Sign in sensitive. Switch without
        # submitting. No password value or length is read from the widget.
        draft = b"unusedFixtureOnly"
        type_masked("Test password", draft)
        find("Sign in")
        switch_environment("B", "Profile alias")
        find("Test password", pyatspi.ROLE_PASSWORD_TEXT)
        ready("Create test account")
        fill("Profile alias")
        # Entry text alone can precede Angular validation. Wait for the
        # committed alias to be reflected in the separate native caption.
        caption = fixtures["Profile alias"] + "@example.invalid · Isolated local service. Use a unique test password only."
        wait_for("alias reflected by the login component", lambda: next(
            visible(caption, pyatspi.ROLE_LABEL, sensitive=False), None
        ) is not None)
        disabled("Sign in", "The previous login draft survived changing the server")
        click("Get password hint")
        find("Request password hint", pyatspi.ROLE_HEADING, sensitive=False)
        find("Request hint")
        switch_environment("A", "Hint account alias")
        disabled("Request hint", "The previous hint alias survived changing the server")
        fill("Hint account alias")
        find("Request hint")
        switch_environment("B", "Hint account alias")
        click("Cancel")
        wait_text("Profile alias", "")
        ready("Create test account")
        print("Verified native environment changes clear login and hint drafts")

    def check_registration_destination():
        # Refresh both configurations by switching again, after the owner
        # has logged out. Only the server which received registration closes
        # signup. This verifies actual routing independently of the UI label.
        fixed_environment("Test server · ", "B")
        click("Sign in to test server")
        fill("Profile alias")
        switch_environment("A", "Profile alias")
        ready("Create test account")
        click("Back to profiles")
        fixed_environment("Test server · ", "A")
        ready("Register on test server")
        click("Sign in to test server")
        fill("Profile alias")
        switch_environment("B", "Profile alias")
        click("Back to profiles")
        fixed_environment("Test server · ", "B")
        find("This test service does not allow another local registration.",
             pyatspi.ROLE_LABEL, sensitive=False, timeout=timeout)
        if next(visible("Register on test server", pyatspi.ROLE_PUSH_BUTTON,
                        sensitive=False, include_clipped=True), None) is not None:
            raise AssertionError("Signup remained available on the registered server")
        print("Verified registration only on the selected test server")

    def open_team_folder(*, create=False, imported=False):
        click("Shared folders")
        if create:
            click("Create test team")
            find("Shared folder name", pyatspi.ROLE_TEXT, timeout=timeout)
            paste("Shared folder name", folder_name)
            click("Add shared folder")
        ready("Folder · " + folder_name)
        find("Organization", pyatspi.ROLE_COMBO_BOX)
        count = 0 if create else 2 if imported else 1
        find(f"{count} active", pyatspi.ROLE_LABEL, sensitive=False)
        click("Folder · " + folder_name)
        find("Shared folder", pyatspi.ROLE_COMBO_BOX)
        wait_text("Search vault", "")
        if create:
            find("No matching items.", pyatspi.ROLE_LABEL, sensitive=False)
        else:
            ready(team_note)
            if imported:
                ready(imported_note)
            else:
                ready("Assign collections")
        # Opening a shared folder clears the search. The personal note
        # should still be absent even though it exists in the same account.
        wait_for("personal note excluded from shared folder", lambda: next(
            visible(note_name, pyatspi.ROLE_PUSH_BUTTON, sensitive=False, include_clipped=True), None
        ) is None)

    def hidden():
        find("Show text")
        wait_for("hidden Send text to leave the accessible tree", lambda: next(
            visible("Send text", pyatspi.ROLE_TEXT, sensitive=False, include_clipped=True), None
        ) is None)

    def click_toggle(label):
        roles = [pyatspi.ROLE_CHECK_BOX, pyatspi.ROLE_TOGGLE_BUTTON]
        if hasattr(pyatspi, "ROLE_SWITCH"):
            roles.append(pyatspi.ROLE_SWITCH)

        def toggle_role():
            for role in roles:
                if next(visible(label, role), None) is not None:
                    return role
            return None

        role = wait_for("enabled toggle " + label, toggle_role)
        click(label, role)

    def hide_by_default():
        click_toggle("Hide text by default")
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
        find("Your vault is locked", pyatspi.ROLE_HEADING, sensitive=False)
        fixed_environment("Accessing ", "B")
        find("Back to profiles", timeout=timeout)
        find("Sign in", sensitive=False, timeout=timeout)
        wait_for("locked vault controls", lambda: all(
            next(visible(name, pyatspi.ROLE_PUSH_BUTTON, sensitive=False, include_clipped=True), None) is None
            for name in ("Send", "Lock vault", "Sync now", "Devices", "Refresh devices", "Shared folders", "All vault items",
                         team_note, note_name, imported_note, managed_note)
        ))

    def check_vault_hidden():
        # Include insensitive and off-screen controls. Merely disabling the
        # underlying vault while showing a challenge would expose its contents.
        protected = [("Search vault", pyatspi.ROLE_TEXT)] + [
            (name, pyatspi.ROLE_PUSH_BUTTON)
            for name in ("Send", "Lock vault", "Sync now", "Devices", "Refresh devices", "Shared folders", "All vault items",
                         team_note, note_name, imported_note, managed_note)
        ]
        if any(next(visible(name, role, sensitive=False, include_clipped=True), None) is not None
               for name, role in protected):
            raise AssertionError("Vault controls exposed before login completed")

    def register():
        # Observe the isolated server while the native SDK can block GTK.
        # The fixture itself enforces the original ticket and code lifetimes.
        other = Path(f"/receipts/{phase}-signup-A.log")
        selected = Path(f"/receipts/{phase}-signup-B.log")
        progress = RegistrationProgress(timeout, print)

        def events():
            if other.read_text(encoding="ascii"):
                raise AssertionError("Unexpected registration activity on the other server")
            return selected.read_text(encoding="ascii").splitlines()

        if tuple(events()) != progress.stages[:2]:
            raise AssertionError("Expected two test registration requests before submit")
        start = click("Register and sign in")

        def challenge():
            return progress.observe(events(), time.monotonic() - start)

        wait_for("registration acceptance and device challenge", challenge, timeout * 2 + 1)

    def authenticate(*, enter, prompt_timeout=timeout):
        find("Verification code", pyatspi.ROLE_PASSWORD_TEXT, timeout=prompt_timeout)
        check_vault_hidden()
        if next(visible("Authenticator code", pyatspi.ROLE_PASSWORD_TEXT, sensitive=False,
                        include_clipped=True), None) is not None:
            raise AssertionError("Authenticator visible before device verification")
        disabled("Continue logging in", "An empty device challenge must not allow sign-in")
        find("Resend code")
        if enter:
            click("Resend code")
            find("A replacement code is ready in the test fixture.", pyatspi.ROLE_LABEL,
                 sensitive=False, timeout=timeout)
            disabled("Resend code", "A second resend must not be available")
            type_masked("Verification code", replacement_code, enter_after="Continue logging in")
        else:
            type_masked("Verification code", device_code)
            click("Continue logging in")

        find("Authenticator code", pyatspi.ROLE_PASSWORD_TEXT, timeout=timeout)
        wait_for("device verification removed", lambda: next(
            visible("Verification code", pyatspi.ROLE_PASSWORD_TEXT, sensitive=False, include_clipped=True), None
        ) is None)
        check_vault_hidden()
        print("Verified isolated device challenge via", "resend and Enter" if enter else "button")
        find("Verify your identity", pyatspi.ROLE_HEADING, sensitive=False)
        find("Back to sign in")
        disabled("Continue sign in", "An empty authenticator challenge must not allow sign-in")
        type_masked("Authenticator code", authenticator_code, enter_after="Continue sign in" if enter else None)
        if not enter:
            click("Continue sign in")
        ready("Sync now")
        wait_for("authenticator challenge removed", lambda: next(
            visible("Authenticator code", pyatspi.ROLE_PASSWORD_TEXT, sensitive=False, include_clipped=True), None
        ) is None)
        print("Verified isolated authenticator challenge via", "Enter" if enter else "button")

    def sign_in():
        test_password("Test password")
        click("Sign in")
        authenticate(enter=False)

    def check_devices(*, history):
        # Both logins use the same account on B, each with a fresh Linux device ID.
        title = fixtures["Profile alias"] + " · Test server · All items"
        find(title, pyatspi.ROLE_HEADING, sensitive=False, timeout=timeout)

        def rows(count):
            find("Current session", pyatspi.ROLE_LABEL, sensitive=False, timeout=timeout)
            wait_for("expected Linux device rows", lambda: len(list(visible(
                "Desktop - Linux", pyatspi.ROLE_LABEL, sensitive=False, include_clipped=True
            ))) == count, timeout)
            ready("Refresh devices")
            if count == 2:
                ready("Remove device 2")
            for number in ((1, 2) if count == 1 else (1,)):
                if next(visible(f"Remove device {number}", pyatspi.ROLE_PUSH_BUTTON,
                                sensitive=False, include_clipped=True), None) is not None:
                    raise AssertionError("Unexpected device removal action")

        click("Devices")
        expected = 2 if history else 1
        rows(expected)
        click("Refresh devices")
        find("Devices refreshed", pyatspi.ROLE_LABEL, sensitive=False, timeout=timeout)
        rows(expected)
        if history:
            click("Remove device 2", fully_visible=True)
            ready("Remove from history")
            click("Cancel")
            wait_for("device removal cancelled", lambda: next(visible(
                "Remove from history", pyatspi.ROLE_PUSH_BUTTON, sensitive=False, include_clipped=True
            ), None) is None)
            rows(2)
            click("Remove device 2", fully_visible=True)
            click("Remove from history")
            find("Device removed from test history", pyatspi.ROLE_LABEL, sensitive=False, timeout=timeout)
            rows(1)
            click("Close")
            ready("Sync now")
            click("Devices")
            rows(1)
        click("Close")
        ready("Sync now")
        if history:
            print("Verified GTK device history and confirmed removal")

    def receive_after_lock():
        # Only the private Xvfb clipboard carries this synthetic link. Never
        # extract its value through AT-SPI, argv, logs or screenshots.
        click("Send")
        click(send_name)
        click("Show test link")
        click("Test Send link", pyatspi.ROLE_TEXT)
        wait_for("focus in the link view", lambda: any(
            node.getState().contains(pyatspi.STATE_FOCUSED)
            for node in visible("Test Send link", pyatspi.ROLE_TEXT)
        ))
        try:
            xdo("key", "ctrl+a", "ctrl+c")
            lock()
            wait_for("remove the owner's link on lock", lambda: all(
                next(visible(name, role, sensitive=False, include_clipped=True), None) is None
                for name, role in (("Test Send link", pyatspi.ROLE_TEXT), ("Hide link", pyatspi.ROLE_PUSH_BUTTON))
            ))
            click("Back to profiles")
            click("Open Send link")
            click("Test Send link", pyatspi.ROLE_PASSWORD_TEXT)
            wait_for("focus in the recipient form", lambda: any(
                node.getState().contains(pyatspi.STATE_FOCUSED)
                for node in visible("Test Send link", pyatspi.ROLE_PASSWORD_TEXT)
            ))
            xdo("key", "ctrl+v")
            ready("Open Send")
        finally:
            subprocess.run(["xclip", "-selection", "clipboard"], input=b"",
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           check=True, timeout=5)
        click("Open Send")
        ready("Open another Send")
        hidden()
        click("Show text")
        check_text("Send text")
        click("Hide text")
        hidden()
        click("Back to start")
        ready("Open Send link")
        print("Verified isolated Send after locking the owner")

    def check_imported_note():
        ready(imported_note)
        find("Shared folder", pyatspi.ROLE_COMBO_BOX)
        ready(team_note)
        click(imported_note)
        find("Owned by Test team 1", pyatspi.ROLE_LABEL, sensitive=False)
        click("Show notes")
        check_text("Notes", "CSV notes")
        click("Cancel")
        ready("Sync now")

    def check_my_items():
        started = time.monotonic()

        def open_my_items():
            find("Folder · Team workspace", sensitive=False, timeout=timeout)
            ready("My items")
            if next(visible("Folder · My items", pyatspi.ROLE_PUSH_BUTTON,
                            sensitive=False, include_clipped=True), None) is not None:
                raise AssertionError("The default collection appeared as a shared folder")
            click("My items")

        def check_page(*, empty=False):
            find("My items · Test team 2", pyatspi.ROLE_LABEL, sensitive=False, timeout=timeout)
            ready("All vault items")
            wait_text("Search vault", "")
            if empty:
                find("No matching items.", pyatspi.ROLE_LABEL, sensitive=False)
            else:
                ready(managed_note)
            # A search, disabled rows or viewport clipping must not explain
            # the absence of the other team's records and the personal note.
            wait_for("My items excludes other vaults", lambda: all(
                next(visible(name, pyatspi.ROLE_PUSH_BUTTON, sensitive=False, include_clipped=True), None) is None
                for name in (note_name, team_note, imported_note)
            ))

        click("Shared folders")
        click("Join managed test team")
        open_my_items()
        check_page(empty=True)
        click("New item")
        click("Secure note")
        find("Owned by Test team 2", pyatspi.ROLE_LABEL, sensitive=False)
        paste("Name", managed_note)
        click("Save")
        check_page()
        lock()
        sign_in()

        # A new session starts on the first team. Wait for the second option
        # in the real GTK popup before moving the selection with X11 keys.
        click("Shared folders")
        ready("Folder · " + folder_name)
        click("Organization", pyatspi.ROLE_COMBO_BOX)
        find("Test team 2", pyatspi.ROLE_LABEL, sensitive=False)
        xdo("key", "Down", "Return")
        open_my_items()
        check_page()
        click(managed_note)
        find("Owned by Test team 2", pyatspi.ROLE_LABEL, sensitive=False)
        wait_text("Name", managed_note)
        click("Cancel")
        ready("All vault items")
        click("All vault items")
        wait_for("return from My items", lambda: next(
            visible("My items · Test team 2", pyatspi.ROLE_LABEL, sensitive=False, include_clipped=True), None
        ) is None)
        ready("Send")
        print("Verified organization My items after sign-in", round(time.monotonic() - started), "seconds")

    def check_challenge_switch():
        started = time.monotonic()
        local = "switch-fixture"
        target = "Switch to " + local
        click("Create test profile")
        paste("Profile alias", local)
        test_password("Test password", second=True)
        test_password("Confirm test password", second=True)
        create_offline_profile()
        click("Lock vault")
        ready("Back to profiles")
        click("Back to profiles")
        fixed_environment("Test server · ", "B")
        click("Sign in to test server")
        fill("Profile alias")

        def interrupt(field, code, submit):
            find(field, pyatspi.ROLE_PASSWORD_TEXT, timeout=timeout)
            type_masked(field, code)
            ready(submit)
            click("Switch account")
            ready(target)
            check_vault_hidden()
            wait_for("no verification inputs in switcher", lambda: all(
                next(visible(name, role, sensitive=False, include_clipped=True), None) is None
                for name in ("Verification code", "Authenticator code", "Test password")
                for role in (pyatspi.ROLE_PASSWORD_TEXT, pyatspi.ROLE_TEXT)
            ))

        test_password("Test password")
        click("Sign in")
        interrupt("Verification code", device_code, "Continue logging in")
        click("Cancel")
        check_text("Profile alias")
        disabled("Sign in", "Cancelling the switch must require fresh credentials")
        test_password("Test password")
        click("Sign in")
        find("Verification code", pyatspi.ROLE_PASSWORD_TEXT, timeout=timeout)
        type_masked("Verification code", device_code, enter_after="Continue logging in")
        interrupt("Authenticator code", authenticator_code, "Continue sign in")
        click(target)
        find("Accessing offline.example.invalid", pyatspi.ROLE_LABEL, sensitive=False, timeout=timeout)
        check_vault_hidden()
        test_password("Test password", second=True)
        click("Unlock")
        ready("Lock vault")
        find(local + " · Offline vault · All items", pyatspi.ROLE_HEADING, sensitive=False, timeout=timeout)
        if next(visible("Sync now", pyatspi.ROLE_PUSH_BUTTON, sensitive=False, include_clipped=True), None) is not None:
            raise AssertionError("Switch returned to a server session")
        click("Lock vault")
        ready("Back to profiles")
        click("Back to profiles")
        ready(local)
        print("Verified switching during both login challenges", round(time.monotonic() - started), "seconds")

    fixed_environment("Test server · ", "A")
    click("Register on test server")
    find("Create account", pyatspi.ROLE_HEADING, sensitive=False)
    fixed_environment("Fixed test environment · ", "A")
    fill("Registration alias")
    click("Already registered? Sign in")
    find("Log in to Bitwarden", pyatspi.ROLE_HEADING, sensitive=False)
    find("Test environment", pyatspi.ROLE_COMBO_BOX)
    check_text("Profile alias")
    check_environment_switching()
    click("Create test account")
    fixed_environment("Fixed test environment · ", "B")
    fill("Registration alias")
    click("Continue registration")
    find("Set a strong password", pyatspi.ROLE_HEADING, sensitive=False)
    fixed_environment("Fixed test environment · ", "B")
    check_text("Profile alias")
    click("Change registration alias")
    fill("Registration alias")
    click("Continue registration")
    check_text("Profile alias")
    click_toggle("Add synthetic password hint")
    test_password("Test password")
    test_password("Confirm test password")
    register()
    # The test server has already issued the challenge. Require GTK readiness.
    authenticate(enter=True, prompt_timeout=50)
    print("Verified test server registration in GTK")
    check_devices(history=False)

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

    # The switch job starts with real server data and the same challenge gates.
    # It owns its own pair of fixtures, profile creation budget and X11 session.
    if phase == "switch":
        lock()
        click("Back to profiles")
        fixed_environment("Test server · ", "B")
        check_challenge_switch()
        return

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

    click("Get password hint")
    find("Request password hint", pyatspi.ROLE_HEADING, sensitive=False)
    fixed_environment("Fixed test environment · ", "B")
    check_text("Hint account alias")
    click("Request hint")
    find("Test password", pyatspi.ROLE_PASSWORD_TEXT, timeout=timeout)
    sign_in()
    check_devices(history=True)
    find("Search vault", pyatspi.ROLE_TEXT, timeout=timeout)
    paste("Search vault", note_name)
    ready(note_name)
    find("All items · 1 item", pyatspi.ROLE_HEADING, sensitive=False)
    wait_for("team note excluded by search", lambda: next(
        visible(team_note, pyatspi.ROLE_PUSH_BUTTON, sensitive=False, include_clipped=True), None
    ) is None)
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
    # This suite has a fresh private copy of the synthetic CSV fixture.
    # Enter the shared folder explicitly, then leave both destination selectors
    # untouched so the test exercises the caller's selected organization and folder.
    open_team_folder()
    click("Import data")
    click("Bitwarden CSV")
    click("Continue import")
    click("Preview import")
    find("Import destination", pyatspi.ROLE_COMBO_BOX, timeout=timeout)
    find("Shared folder", pyatspi.ROLE_COMBO_BOX)
    disabled("Confirm server import", "Organization import must require explicit consent")
    click_toggle("Confirm sharing imported items")
    click("Confirm server import")
    check_imported_note()
    lock()
    sign_in()
    open_team_folder(imported=True)
    check_imported_note()
    print("Verified shared CSV import, folder count, owner and note body after sign-in")
    check_my_items()
    receive_after_lock()
    print("Verified secure note, hidden Send and final lock after signing in again")
    check_registration_destination()
