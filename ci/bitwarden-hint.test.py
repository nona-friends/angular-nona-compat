"""Test hint delivery and session expiry against a disposable local account."""

import json
import unittest
from http.client import HTTPConnection
from pathlib import Path
from runpy import run_path
from threading import Thread


fixture = run_path(str(Path(__file__).with_name("bitwarden-desktop.server.py")))
REGISTER = "/identity/accounts/register/finish"
HINT = "/api/accounts/password-hint"
EMAIL = "hint_test-1@example.invalid"
REMINDER = "Synthetic reminder"


def registration(**options):
    # Structural placeholders only. Registration never uses real credentials.
    sealed = "2.YQ==|Yg==|Yw=="
    common = {"kdf": fixture["KDF"], "salt": EMAIL}
    return {
        "email": EMAIL,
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
            self.assertTrue(reply.read() == b"{}", "Unexpected response body")
            self.assertTrue(reply.getheader("Cache-Control") == "no-store")
            return reply.getheaders()
        finally:
            connection.close()

    def test_one_time_receipt_and_indistinguishable_replies(self):
        expected = self.post(HINT, {"email": EMAIL})
        self.assertFalse(self.server.take_hint_delivery())
        self.post(REGISTER, registration(masterPasswordHint=REMINDER))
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
        self.post(REGISTER, registration(**options))
        self.assertTrue(self.post(HINT, {"email": EMAIL}) == expected)
        self.assertFalse(self.server.take_hint_delivery())

    def test_omitted_hint(self):
        self.check_without_hint()

    def test_null_hint(self):
        self.check_without_hint(masterPasswordHint=None)

    def test_server_expiry_and_reauthentication(self):
        self.post(REGISTER, registration())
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
        for value in ("", "other", REMINDER + " ", False, [], {}):
            self.post(REGISTER, registration(masterPasswordHint=value), 400)
            self.assertTrue(self.server.account is None)
        self.post(REGISTER, registration(masterPasswordHint=REMINDER))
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
