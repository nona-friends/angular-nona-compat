"""Catch drift in the X11 fixture labels before compiling a large ELF."""
import ast
from pathlib import Path
from types import SimpleNamespace
import unittest

from bitwarden_desktop_fields import FIXTURE_FIELDS, click_point, effective_sensitive, require_fixture_field


class DriverGeometryTest(unittest.TestCase):
    def test_device_action_must_fit_next_to_its_group(self):
        rect = SimpleNamespace(x=1000, y=312, width=160, height=40)
        self.assertEqual(click_point(rect, 1180, 820, fully_visible=True), (1080, 332))
        for x, y in ((1021, 312), (1100, 312), (-1, 312), (1000, -1), (1000, 781)):
            rect.x, rect.y = x, y
            self.assertIsNone(click_point(rect, 1180, 820, fully_visible=True))
        rect.x, rect.y = 1021, 312
        self.assertEqual(click_point(rect, 1180, 820), (1101, 332))
        rect.width = 0
        self.assertIsNone(click_point(rect, 1180, 820))


class DriverSensitivityTest(unittest.TestCase):
    atspi = SimpleNamespace(ROLE_APPLICATION=1, ROLE_FRAME=2, STATE_SENSITIVE=3, STATE_DEFUNCT=4)

    def node(self, parent=None, *, role=5, sensitive=True):
        flags = {self.atspi.STATE_SENSITIVE} if sensitive else set()
        state = SimpleNamespace(contains=flags.__contains__)
        return SimpleNamespace(parent=parent, flags=flags, getState=lambda: state, getRole=lambda: role)

    def test_button_follows_the_clipping_container_in_both_directions(self):
        frame = self.node(role=self.atspi.ROLE_FRAME)
        clip = self.node(frame, sensitive=False)
        button = self.node(self.node(clip))
        self.assertTrue(button.getState().contains(self.atspi.STATE_SENSITIVE))
        self.assertIs(effective_sensitive(button, self.atspi), False)
        clip.flags.add(self.atspi.STATE_SENSITIVE)
        self.assertIs(effective_sensitive(button, self.atspi), True)
        clip.flags.clear()
        self.assertIs(effective_sensitive(button, self.atspi), False)

    def test_disabled_leaf_and_application_boundary(self):
        app = self.node(role=self.atspi.ROLE_APPLICATION, sensitive=False)
        self.assertIs(effective_sensitive(self.node(app), self.atspi), True)
        self.assertIs(effective_sensitive(self.node(app, sensitive=False), self.atspi), False)

    def test_detaching_or_defunct_controls_cannot_pass_a_disabled_check(self):
        clip = self.node(sensitive=False)
        leaf = self.node(clip)
        self.assertIsNone(effective_sensitive(leaf, self.atspi))
        clip.parent = self.node(role=self.atspi.ROLE_FRAME)
        clip.flags.add(self.atspi.STATE_DEFUNCT)
        self.assertIsNone(effective_sensitive(leaf, self.atspi))
        clip.parent = leaf
        clip.flags.clear()
        self.assertIsNone(effective_sensitive(leaf, self.atspi))

    def test_desktop_drivers_use_effective_sensitivity(self):
        for name in ("bitwarden-desktop.py", "bitwarden_desktop_remote.py"):
            code = Path(__file__).with_name(name).read_text(encoding="utf-8")
            self.assertFalse("STATE_SENSITIVE" in code, name)
            self.assertTrue("disabled(" in code, name)


class DriverFieldsTest(unittest.TestCase):
    def test_both_drivers_use_the_approved_fields(self):
        seen = set()
        for driver in ("bitwarden-desktop.py", "bitwarden_desktop_remote.py"):
            module = ast.parse(Path(__file__).with_name(driver).read_text(encoding="utf-8"))
            for call in ast.walk(module):
                if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Name)
                        and call.func.id in ("paste", "wait_text")):
                    continue
                arg = call.args[0]
                # paste delegates to wait_text with its own validated label.
                if call.func.id == "wait_text" and isinstance(arg, ast.Name) and arg.id == "name":
                    continue
                with self.subTest(driver=driver, line=call.lineno):
                    self.assertIsInstance(arg, ast.Constant)
                    require_fixture_field(arg.value)
                    seen.add(arg.value)
        self.assertEqual(seen, FIXTURE_FIELDS)

    def test_settings_search_and_timeout_are_allowed(self):
        require_fixture_field("Search settings")
        require_fixture_field("Inactivity timeout (minutes)")

    def test_unknown_and_masked_inputs_stay_out(self):
        for name in ("Unknown field", "Test password", "Test PIN", "Verification code",
                     "Authenticator code", "File password", "Confirm file password",
                     "Current master password", "New master password", "Confirm new master password",
                     "Password", "Export password", "Test Send link"):
            with self.subTest(name=name), self.assertRaises(AssertionError):
                require_fixture_field(name)


if __name__ == "__main__":
    unittest.main()
