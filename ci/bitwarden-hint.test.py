"""Test two-step registration, hint delivery and expiry on a disposable local account."""

import json
import re
import time
import unittest
from contextlib import redirect_stderr, redirect_stdout
from http.client import HTTPConnection
from io import StringIO
from pathlib import Path
from runpy import run_path
from threading import Thread


fixture = run_path(str(Path(__file__).with_name("bitwarden-desktop.server.py")))
VERIFY = "/identity/accounts/register/send-verification-email"
REGISTER = "/identity/accounts/register/finish"
HINT = "/api/accounts/password-hint"
EMAIL = "hint_test-1@example.invalid"
REMINDER = "Synthetic reminder"


def verification(email=EMAIL):
    return {"email": email, "name": None, "receiveMarketingEmails": False}


def registration(email=EMAIL, **options):
    # Structural placeholders only. Registration never uses real credentials.
    sealed = "2.YQ==|Yg==|Yw=="
    common = {"kdf": fixture["KDF"], "salt": email}
    return {
        "email": email,
        "masterPasswordAuthentication": {**common, "masterPasswordAuthenticationHash": "fixture"},
        "masterPasswordUnlock": {**common, "masterKeyWrappedUserKey": sealed, "containedKeyId": "fixture"},
        "accountKeys": {
            "publicKeyEncryptionKeyPair": {"wrappedPrivateKey": sealed},
            "signatureKeyPair": {"wrappedSigningKey": sealed},
            "securityState": {"securityState": "fixture"},
        },
        **options,
    }


class HintTest(unittest.TestCase):
    def setUp(self):
        self.server = fixture["Fixture"](("127.0.0.1", 0), fixture["Handler"])
        self.addCleanup(self.server.server_close)
        thread = Thread(target=self.server.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def post(self, path, body, status=200, **headers):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            raw = body if isinstance(body, bytes) else json.dumps(body).encode()
            connection.request("POST", path, raw, {"Content-Type": "application/json", **headers})
            reply = connection.getresponse()
            self.assertEqual(reply.status, status)
            # Do not include unexpected response data in failure diagnostics.
            data = reply.read()
            self.assertTrue(reply.getheader("Cache-Control") == "no-store")
            self.assertTrue(reply.getheader("Content-Type") == "application/json")
            if path == VERIFY and status == 200:
                value = json.loads(data)
                self.assertTrue(isinstance(value, str) and bool(re.fullmatch(r"[A-Za-z0-9_-]{43}", value)))
                self.assertFalse(value in str(reply.getheaders()))
                return value
            self.assertTrue(data == b"{}", "Unexpected response body")
            return reply.getheaders()
        finally:
            connection.close()

    def register(self, **options):
        value = self.post(VERIFY, verification())
        self.post(REGISTER, registration(emailVerificationToken=value, **options))

    def check_config(self, disabled=None, **headers):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            connection.request("GET", "/api/config", headers=headers)
            reply = connection.getresponse()
            self.assertEqual(reply.status, 400 if disabled is None else 200)
            self.assertTrue(reply.getheader("Cache-Control") == "no-store")
            self.assertTrue(reply.getheader("Content-Type") == "application/json")
            expected = {} if disabled is None else {"settings": {
                "disableUserRegistration": disabled, "enableEmailVerification": False,
            }}
            self.assertTrue(reply.read() == json.dumps(expected, separators=(",", ":")).encode(),
                            "Unexpected config response")
        finally:
            connection.close()

    def test_config_before_and_after_registration(self):
        self.check_config(False)
        value = self.post(VERIFY, verification())
        self.check_config(False)
        body = registration(emailVerificationToken=value)
        self.post(REGISTER, body)
        self.check_config(True)
        self.server.disable_user_registration = True
        self.post(VERIFY, verification(), 409)
        self.post(REGISTER, body, 409)

    def test_config_rejects_credentials(self):
        for header in ("authorization", "CoOkIe"):
            for value in ("", "fixture"):
                self.check_config(**{header: value})
        self.check_config(False)

    def test_registration_disabled_clears_pending(self):
        self.server.disable_user_registration = True
        self.check_config(True)
        self.post(VERIFY, verification(), 403)
        self.assertTrue(self.server._verification is None)
        self.server.disable_user_registration = False
        value = self.post(VERIFY, verification())
        body = registration(emailVerificationToken=value)
        self.server.disable_user_registration = True
        self.check_config(True)
        self.post(REGISTER, body, 403)
        self.assertTrue(self.server._verification is None and self.server.account is None)
        self.server.disable_user_registration = False
        self.check_config(False)
        self.post(REGISTER, body, 400)
        self.register()

    def test_verification_request_shape(self):
        for body in (
            {}, [], {"email": EMAIL}, verification("a@other.invalid"), verification("A@example.invalid"),
            verification("x" * 33 + "@example.invalid"), {**verification(), "extra": None},
            {**verification(), "name": ""}, {**verification(), "receiveMarketingEmails": True},
            {**verification(), "receiveMarketingEmails": 0},
            b'{"name":null,"email":"a@example.invalid","email":"b@example.invalid","receiveMarketingEmails":false}',
        ):
            self.post(VERIFY, body, 400)
        self.post(VERIFY, verification(), 400, **{"Content-Type": "text/plain"})
        for header in ("authorization", "CoOkIe"):
            for value in ("", "fixture"):
                self.post(VERIFY, verification(), 400, **{header: value})
        self.assertTrue(self.server._verification is None and self.server.account is None)

    def test_finish_requires_matching_token_once(self):
        self.post(REGISTER, registration(), 400)
        self.post(REGISTER, registration(emailVerificationToken="invalid"), 400)
        value = self.post(VERIFY, verification())
        self.post(REGISTER, registration(), 400)
        for invalid in (None, False, [], {}, "", "wrong", "неверно"):
            self.post(REGISTER, registration(emailVerificationToken=invalid), 400)
        self.post(REGISTER, registration("other@example.invalid", emailVerificationToken=value), 400)
        body = registration(emailVerificationToken=value)
        for header in ("Authorization", "Cookie"):
            self.post(REGISTER, body, 400, **{header: "fixture"})
        self.assertTrue(self.server.account is None)
        headers = self.post(REGISTER, body)
        self.assertTrue(self.server._verification is None)
        self.assertFalse(value in str(headers) or value in json.dumps(self.server.account))
        self.assertFalse(value in json.dumps(fixture["snapshot"](self.server.account)))
        self.assertFalse(self.server.take_hint_delivery())
        self.post(REGISTER, body, 409)
        self.post(VERIFY, verification(), 409)
        self.assertTrue(self.server._verification is None)

    def test_signup_receipt_contains_only_stages(self):
        self.assertIsNone(self.server.registration_log)
        log = self.server.registration_log = StringIO()
        self.post(VERIFY, verification())
        self.register(masterPasswordHint=REMINDER)
        self.assertTrue(log.getvalue() == "issued\nissued\naccepted\n")
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            connection.request("POST", "/identity/accounts/prelogin/password", json.dumps({"email": EMAIL}))
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            response.read()
        finally:
            connection.close()
        self.assertTrue(log.getvalue() == "issued\nissued\naccepted\nprelogin\n")
        with self.assertRaises(ValueError):
            self.server.registration_event("unrecognized")
        self.assertTrue(log.getvalue().endswith("prelogin\n"))

    def test_rejected_signup_ends_receipt(self):
        log = self.server.registration_log = StringIO()
        self.post(VERIFY, verification())
        self.post(REGISTER, {}, 400)
        self.register()
        self.assertTrue(log.getvalue() == "issued\nrejected\n")

    def test_no_verification_in_logs_or_retained_metadata(self):
        with StringIO() as log, redirect_stdout(log), redirect_stderr(log):
            value = self.post(VERIFY, verification())
            invalid = registration(emailVerificationToken=value)
            invalid["accountKeys"]["securityState"]["extra"] = value
            self.post(REGISTER, invalid, 400)
            self.assertTrue(self.server.account is None)
            self.post(REGISTER, registration(emailVerificationToken=value))
            self.assertFalse(value in log.getvalue())

    def test_new_request_invalidates_previous_address_and_token(self):
        first = self.post(VERIFY, verification())
        second = self.post(VERIFY, verification())
        self.assertTrue(first != second)
        self.post(REGISTER, registration(emailVerificationToken=first), 400)
        other = "other@example.invalid"
        third = self.post(VERIFY, verification(other))
        self.post(REGISTER, registration(emailVerificationToken=second), 400)
        self.post(REGISTER, registration(emailVerificationToken=third), 400)
        self.assertTrue(self.server.account is None)
        self.post(REGISTER, registration(other, emailVerificationToken=third))

    def test_expired_verification_and_retry(self):
        log = self.server.registration_log = StringIO()
        before = time.monotonic()
        value = self.post(VERIFY, verification())
        self.assertTrue(before + 300 <= self.server._verification[2] <= time.monotonic() + 300)
        # Advance just this pending deadline without sleeping or changing the session clock.
        self.server._verification = EMAIL, value, 0
        self.post(REGISTER, registration(emailVerificationToken=value), 400)
        self.assertTrue(self.server.account is None and self.server._verification is None)
        self.register()
        self.assertTrue(log.getvalue() == "issued\nexpired\n")

    def test_one_time_receipt_and_indistinguishable_replies(self):
        expected = self.post(HINT, {"email": EMAIL})
        self.assertFalse(self.server.take_hint_delivery())
        self.register(masterPasswordHint=REMINDER)
        for alias in ("x", "a" * 32):
            self.assertTrue(self.post(HINT, {"email": alias + "@example.invalid"}) == expected)
            self.assertFalse(self.server.take_hint_delivery())
        self.assertTrue(self.post(HINT, {"email": EMAIL}) == expected)
        sync = json.dumps(fixture["snapshot"](self.server.account))
        self.assertFalse(any(key in sync for key in (REMINDER, "has_hint", "hint_delivered")))
        self.assertTrue(self.server.take_hint_delivery())
        self.assertFalse(self.server.take_hint_delivery())

    def check_without_hint(self, **options):
        expected = self.post(HINT, {"email": EMAIL})
        self.register(**options)
        self.assertTrue(self.post(HINT, {"email": EMAIL}) == expected)
        self.assertFalse(self.server.take_hint_delivery())

    def test_omitted_hint(self):
        self.check_without_hint()

    def test_null_hint(self):
        self.check_without_hint(masterPasswordHint=None)

    def test_server_expiry_and_reauthentication(self):
        self.register()
        account = self.server.account

        def sign_in():
            status, data = fixture["token"](account, {
                "grant_type": "password", "client_id": "desktop", "username": EMAIL, "password": "fixture",
            })
            self.assertEqual(status, 200)
            self.assertEqual(data["expires_in"], 3600)
            return data["access_token"]

        def profile_status(token):
            connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
            try:
                connection.request("GET", "/api/accounts/profile", headers={"Authorization": "Bearer " + token})
                reply = connection.getresponse()
                reply.read()
                return reply.status
            finally:
                connection.close()

        original = sign_in()
        self.assertEqual(profile_status(original), 200)
        account["expires_at"] = 0
        self.assertEqual(profile_status(original), 401)
        new = sign_in()
        self.assertEqual(profile_status(original), 401)
        self.assertEqual(profile_status(new), 200)

    def test_invalid_requests_leave_no_receipt(self):
        pending = self.post(VERIFY, verification())
        for value in ("", "other", REMINDER + " ", False, [], {}):
            self.post(REGISTER, registration(emailVerificationToken=pending, masterPasswordHint=value), 400)
            self.assertTrue(self.server.account is None)
        # Invalid registration fields do not spend a valid verification.
        self.post(REGISTER, registration(emailVerificationToken=pending, masterPasswordHint=REMINDER))
        for address in ("@example.invalid", "a" * 33 + "@example.invalid", "a@other.invalid",
                        "a.b@example.invalid", "A@example.invalid", " " + EMAIL, EMAIL + "\n", None, []):
            self.post(HINT, {"email": address}, 400)
        duplicate = b'{"email":"a@example.invalid","email":"hint_test-1@example.invalid"}'
        for body in ({}, [], {"email": EMAIL, "hint": REMINDER}, duplicate):
            self.post(HINT, body, 400)
        for name in ("authorization", "CoOkIe"):
            for value in ("", "fixture"):
                self.post(HINT, {"email": EMAIL}, 400, **{name: value})
        self.assertFalse(self.server.take_hint_delivery())


if __name__ == "__main__":
    unittest.main()
