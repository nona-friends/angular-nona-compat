"""Catch drift in the X11 fixture labels before compiling a large ELF."""
import ast
from pathlib import Path
import unittest

from bitwarden_desktop_fields import FIXTURE_FIELDS, require_fixture_field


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
