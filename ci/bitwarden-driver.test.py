"""Catch drift in the X11 fixture labels before compiling a large ELF."""
import ast
from pathlib import Path
from types import SimpleNamespace
import unittest

from bitwarden_desktop_fields import (
    FIXTURE_FIELDS, ProfileCreation, RegistrationProgress, click_point, effective_sensitive, require_fixture_field,
)


class RegistrationTest(unittest.TestCase):
    def test_registration_and_device_are_distinct(self):
        messages = []
        monitor = RegistrationProgress(300, messages.append)
        events = RegistrationProgress.stages
        self.assertFalse(monitor.observe(events[:2], 0))
        self.assertFalse(monitor.observe(events[:3], 280))
        self.assertFalse(monitor.observe(events[:4], 285))
        self.assertTrue(monitor.observe(events, 310))
        self.assertEqual(messages, ["Test server accepted observed at 280.0s",
                                    "Test server prelogin observed at 285.0s",
                                    "Test server device observed at 310.0s"])

    def test_late_acceptance_or_challenge_cannot_pass(self):
        events = RegistrationProgress.stages
        with self.assertRaisesRegex(AssertionError, "acceptance"):
            RegistrationProgress(300, print).observe(events, 300)
        monitor = RegistrationProgress(300, lambda line: None)
        monitor.observe(events[:3], 10)
        monitor.observe(events[:4], 290)
        with self.assertRaisesRegex(AssertionError, "device challenge"):
            monitor.observe(events, 310)

    def test_reject_expiry_truncation_and_unexpected_data(self):
        events = RegistrationProgress.stages
        for invalid in ((), events[:1], events[:2] + ("expired",), events[:3] + ("rejected",),
                        events[:3] + ("device",), events + ("private",)):
            messages = []
            with self.assertRaises(AssertionError) as error:
                RegistrationProgress(300, messages.append).observe(invalid, 1)
            self.assertFalse(messages)
            self.assertNotIn("private", str(error.exception))
        monitor = RegistrationProgress(300, lambda line: None)
        monitor.observe(events[:3], 1)
        with self.assertRaisesRegex(AssertionError, "stages"):
            monitor.observe(events[:2], 2)


class CreationTest(unittest.TestCase):
    def test_only_persistence_is_ready(self):
        events = ProfileCreation.stages
        monitor = ProfileCreation(300, lambda line: None)
        self.assertFalse(monitor.observe([], 0, 0))
        self.assertFalse(monitor.observe(events[:1], 1, 0))
        self.assertFalse(monitor.observe(events[:2], 130, 117))
        self.assertTrue(monitor.observe(events, 132, 119))
        self.assertFalse(monitor.extended)

    def test_active_sdk_may_finish_once(self):
        messages = []
        monitor = ProfileCreation(300, messages.append)
        events = ProfileCreation.stages
        self.assertFalse(monitor.observe(events[:1], 240, 211))
        self.assertFalse(monitor.observe(events[:1], 300, 260))
        self.assertTrue(monitor.extended)
        self.assertTrue(any("deadline" in line for line in messages))
        self.assertFalse(monitor.observe(events[:2], 351, 299))
        self.assertTrue(monitor.observe(events, 352, 300))

    def test_missing_events_order_failure_stall_and_absolute_bound(self):
        events = ProfileCreation.stages
        for invalid in ([], events[:1], events[:2]):
            monitor = ProfileCreation(300, lambda line: None)
            monitor.observe(invalid, 240, 120)
            with self.assertRaisesRegex(AssertionError, "stalled"):
                monitor.observe(invalid, 300, 120 if len(invalid) == 1 else 170)
        with self.assertRaisesRegex(AssertionError, "stalled"):
            ProfileCreation(300, lambda line: None).observe(events, 311, 301)
        for invalid in (["profile-saved"], ["profile-failed"], ["profile-init", "profile-failed"], ["unsafe"]):
            with self.assertRaises(AssertionError):
                ProfileCreation(300, lambda line: None).observe(invalid, 1, 0)
        monitor = ProfileCreation(300, lambda line: None)
        monitor.observe(events[:1], 240, 190)
        monitor.observe(events[:1], 300, 235)
        with self.assertRaisesRegex(AssertionError, "hard deadline"):
            monitor.observe(events, 600, 492)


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
