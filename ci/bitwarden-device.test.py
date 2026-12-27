"""Loopback-only checks for the isolated Desktop device challenge."""

import time
import unittest
from io import StringIO
from pathlib import Path
from runpy import run_path
from urllib.parse import urlencode
from uuid import uuid4


auth = run_path(str(Path(__file__).with_name("bitwarden-authenticator.test.py")))
RESEND = "/api/accounts/resend-new-device-otp"
DEVICE = {
    "error": "invalid_grant",
    "ErrorModel": {"Message": "new device verification required"},
    "DeviceVerified": False,
}
BAD_CODE = {"error": "invalid_grant", "error_description": "Invalid New Device OTP"}
REJECTED = {"error": "invalid_grant", "error_description": "Invalid fixture credentials"}


class NewDeviceTest(unittest.TestCase):
    # Reuse the existing HTTP fixture, registration, no-store and vault checks.
    def post(self, path, body, status=200, **headers):
        if path == RESEND:
            headers.setdefault("X-Test-Device", self.form["deviceIdentifier"])
        return auth["AuthenticatorTest"].post(self, path, body, status, **headers)

    register = auth["AuthenticatorTest"].register
    request = auth["AuthenticatorTest"].request
    check_vault = auth["AuthenticatorTest"].check_vault

    def setUp(self):
        auth["AuthenticatorTest"].setUp(self)
        self.server.authenticator = False
        self.server.new_device = True
        self.resend = {"email": self.form["username"], "masterPasswordHash": self.form["password"]}
        self.first = {**self.form, "newDeviceOtp": "369258"}
        self.rotated = {**self.form, "newDeviceOtp": "147258"}

    def start(self):
        reply = self.request(self.form)
        self.assertTrue(reply == DEVICE and reply["DeviceVerified"] is False)
        self.assertIsNotNone(self.server._challenge)
        self.assertTrue(self.server.account["token"] is None and "expires_at" not in self.server.account)

    def reject(self, form, expected=REJECTED, **headers):
        self.assertTrue(self.request(form, **headers) == expected)
        self.assertTrue(self.server._challenge is None)

    def accept(self, form):
        account = self.server.account
        revision = account["revision_ms"]
        reply = self.request(form, 200)
        self.assertTrue(bool(reply.get("access_token")) and reply["access_token"] == account["token"])
        self.assertTrue(self.server._challenge is None)
        self.check_vault(200, reply["access_token"])
        deadline = account["expires_at"]
        self.reject(form)
        self.post(RESEND, self.resend, 400)
        self.assertTrue(account["token"] == reply["access_token"] and account["expires_at"] == deadline)
        self.assertEqual(account["revision_ms"], revision)

    def test_registration_receipt_stops_at_the_first_device_challenge(self):
        log = self.server.registration_log = StringIO()
        self.start()
        self.assertIsNone(self.server.registration_log)
        self.reject({**self.first, "newDeviceOtp": "wrong"}, BAD_CODE)
        self.start()
        self.assertTrue(log.getvalue() == "device\n")

    def test_desktop_password_required_before_device(self):
        self.post(RESEND, self.resend, 400)
        for change in ({"password": "wrong"}, {"username": "other@example.invalid"},
                       {"grant_type": "refresh_token"}, {"client_id": "send"},
                       {"deviceIdentifier": ""}, auth["FACTOR"]):
            self.reject({**self.form, **change})
        self.reject(self.first)
        self.start()
        self.check_vault(401)
        self.accept(self.first)

    def test_wrong_code_consumes_attempt(self):
        for wrong in ("", "36925", "3692580", " 369258", "３６９２５８", "147258", "000000"):
            self.start()
            self.reject({**self.first, "newDeviceOtp": wrong}, BAD_CODE)
            self.reject(self.first)
            self.post(RESEND, self.resend, 400)
        self.assertTrue(self.server.account["token"] is None)
        self.check_vault(401)

    def test_device_and_account_binding(self):
        for change in ({"deviceIdentifier": str(uuid4())}, {"deviceName": "Other test desktop"},
                       {"deviceType": "0"}, {"username": "other@example.invalid"},
                       {"password": "wrong"}, {"remember": "1"}, auth["FACTOR"]):
            self.start()
            self.reject({**self.first, **change})
            self.reject(self.first)
        self.start()
        other = {**self.form, "deviceIdentifier": str(uuid4())}
        self.assertTrue(self.request(other) == DEVICE)
        self.reject(self.first)
        self.start()
        self.server.account["profile"]["id"] = str(uuid4())
        self.post(RESEND, self.resend, 400)
        self.reject(self.first)
        self.assertTrue(self.server.account["token"] is None)

    def test_late_resend_cannot_rotate_a_new_attempt(self):
        self.start()
        other = {**self.form, "deviceIdentifier": str(uuid4())}
        self.assertTrue(self.request(other) == DEVICE)
        pending = self.server._challenge
        # The previous POST may reach the server despite a client abort.
        self.post(RESEND, self.resend, 400)
        auth["AuthenticatorTest"].post(self, RESEND, self.resend, 400)
        self.assertIs(self.server._challenge, pending)
        self.assertFalse(pending.resent)
        self.accept({**other, "newDeviceOtp": "369258"})

    def test_invalid_transport_and_duplicate_fields(self):
        for headers in ({"Authorization": ""}, {"Cookie": "fixture"}, {"Content-Type": "text/plain"}):
            self.start()
            self.reject(self.first, **headers)
            self.reject(self.first)
        self.start()
        self.reject(urlencode(self.first) + "&newDeviceOtp=369258", {})
        self.reject(self.first)
        self.assertTrue(self.server.account["token"] is None)

    def test_resend_is_bound_to_pending_credentials_and_preserves_deadline(self):
        self.start()
        pending = self.server._challenge
        for change in ({"email": "other@example.invalid"}, {"masterPasswordHash": "wrong"},
                       {"masterPasswordHash": None}, {"deviceIdentifier": self.form["deviceIdentifier"]}):
            self.post(RESEND, {**self.resend, **change}, 400)
        self.post(RESEND, {"email": self.resend["email"]}, 400)
        self.post(RESEND, b'{"email":"a","email":"b","masterPasswordHash":"fixture"}', 400)
        for headers in ({"Authorization": ""}, {"Cookie": "fixture"}, {"Content-Type": "text/plain"}):
            self.post(RESEND, self.resend, 400, **headers)
        self.assertTrue(self.server._challenge is pending)
        self.post(RESEND, self.resend)
        self.assertEqual(self.server._challenge.deadline, pending.deadline)
        self.post(RESEND, self.resend, 400)
        self.check_vault(401)
        self.accept(self.rotated)

    def test_resend_invalidates_old_code(self):
        self.start()
        self.post(RESEND, self.resend)
        self.reject(self.first, BAD_CODE)
        self.reject(self.rotated)
        self.assertTrue(self.server.account["token"] is None)
        self.start()
        self.post(RESEND, self.resend)
        self.reject(self.form)
        self.reject(self.first)

    def test_expiry_and_idle_cleanup(self):
        before = time.monotonic()
        self.start()
        pending = self.server._challenge
        self.assertTrue(before + 120 <= pending.deadline <= time.monotonic() + 120)
        self.server._challenge = pending._replace(deadline=0)
        self.post(RESEND, self.resend, 400)
        self.reject(self.first)
        self.start()
        self.post(RESEND, self.resend)
        self.server._challenge = self.server._challenge._replace(deadline=0)
        self.reject(self.rotated)
        self.start()
        self.server._challenge = self.server._challenge._replace(deadline=0)
        self.server.service_actions()
        self.assertTrue(self.server._challenge is None and self.server.account["token"] is None)

    def test_combined_order_and_single_attempt(self):
        self.server.authenticator = True
        final = {**self.first, **auth["FACTOR"]}
        self.start()
        self.reject(final)
        self.reject(self.first)
        for invalid in (self.first, {**self.form, **auth["FACTOR"]}, {**self.rotated, **auth["FACTOR"]},
                        {**final, "deviceIdentifier": str(uuid4())}, {**final, "twoFactorToken": "wrong"},
                        {**final, "twoFactorRemember": "1"}):
            self.start()
            self.assertTrue(self.request(self.first) == auth["CHALLENGE"])
            self.post(RESEND, self.resend, 400)
            self.reject(invalid, BAD_CODE if invalid.get("newDeviceOtp") == "147258" else REJECTED)
            self.reject(final)
        self.start()
        self.assertTrue(self.request(self.first) == auth["CHALLENGE"])
        self.server._challenge = self.server._challenge._replace(deadline=0)
        self.reject(final)
        self.assertTrue(self.server.account["token"] is None)
        self.start()
        self.assertTrue(self.request(self.first) == auth["CHALLENGE"])
        self.accept(final)

    def test_combined_rotated_code_required_until_session(self):
        self.server.authenticator = True
        self.start()
        self.post(RESEND, self.resend)
        self.assertTrue(self.request(self.rotated) == auth["CHALLENGE"])
        self.assertTrue(self.server.account["token"] is None)
        self.check_vault(401)
        self.post(RESEND, self.resend, 400)
        self.accept({**self.rotated, **auth["FACTOR"]})


if __name__ == "__main__":
    unittest.main()
