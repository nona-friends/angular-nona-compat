"""Synthetic, single-attempt Authenticator flow over the loopback fixture."""

import json
import time
import unittest
from http.client import HTTPConnection
from pathlib import Path
from runpy import run_path
from urllib.parse import urlencode
from uuid import uuid4


helpers = run_path(str(Path(__file__).with_name("bitwarden-hint.test.py")))
CHALLENGE = {
    "error": "invalid_grant", "error_description": "Two factor required.",
    "TwoFactorProviders": ["0"], "TwoFactorProviders2": {"0": None},
}
FACTOR = {"twoFactorToken": "246810", "twoFactorProvider": "0", "twoFactorRemember": "0"}


class AuthenticatorTest(unittest.TestCase):
    # Register through the same two HTTP steps as the normal fixture.
    post = helpers["HintTest"].post
    register = helpers["HintTest"].register

    def setUp(self):
        helpers["HintTest"].setUp(self)
        self.server.authenticator = True
        self.register()
        self.form = {
            "grant_type": "password", "client_id": "desktop", "scope": "api offline_access",
            "username": helpers["EMAIL"], "password": "fixture", "deviceIdentifier": str(uuid4()),
            "deviceName": "Isolated desktop fixture", "deviceType": "8",
        }

    def request(self, form, status=400, **headers):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            raw = form if isinstance(form, str) else urlencode(form)
            connection.request("POST", "/identity/connect/token", raw, {
                "Content-Type": "application/x-www-form-urlencoded; charset=utf-8", **headers,
            })
            response = connection.getresponse()
            self.assertEqual(response.status, status)
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            return json.loads(response.read())
        finally:
            connection.close()

    def check_vault(self, status, token=None):
        for path in ("/api/accounts/profile", "/api/sync?excludeDomains=true"):
            connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
            try:
                headers = {"Authorization": "Bearer " + token} if token else {}
                connection.request("GET", path, headers=headers)
                response = connection.getresponse()
                self.assertEqual(response.status, status)
                response.read()
            finally:
                connection.close()

    def challenge(self):
        self.assertTrue(self.request(self.form) == CHALLENGE)
        self.assertTrue(self.server._challenge is not None)

    def reject(self, form, **headers):
        response = self.request(form, **headers)
        self.assertTrue(response == {} or response == {
            "error": "invalid_grant", "error_description": "Invalid fixture credentials",
        })
        self.assertTrue(self.server._challenge is None)

    def test_credentials_before_challenge(self):
        for change in ({"password": "wrong"}, {"username": "other@example.invalid"},
                       {"client_id": "send"}, {"deviceIdentifier": ""}, {"grant_type": "refresh_token"}):
            self.reject({**self.form, **change})
        self.reject({**self.form, **FACTOR})
        self.assertTrue(self.server.account["token"] is None and "expires_at" not in self.server.account)
        self.check_vault(401)

    def test_no_session_before_code_and_no_replay_after_success(self):
        account = self.server.account
        revision = account["revision_ms"]
        self.challenge()
        self.assertTrue(account["token"] is None and "expires_at" not in account)
        self.check_vault(401)
        request = {**self.form, **FACTOR}
        result = self.request(request, 200)
        self.assertTrue(result.get("access_token") and "TwoFactorToken" not in result)
        self.assertTrue(self.server._challenge is None)
        deadline = account["expires_at"]
        self.reject(request)
        self.assertTrue(account["token"] == result["access_token"] and account["expires_at"] == deadline)
        self.assertEqual(account["revision_ms"], revision)
        self.check_vault(200, result["access_token"])
        self.challenge()

    def test_each_failure_spends_the_attempt(self):
        request = {**self.form, **FACTOR}
        invalid = [{**request, **change} for change in (
            {"twoFactorToken": "incorrect"}, {"twoFactorToken": " 246810"}, {"twoFactorProvider": "5"},
            {"twoFactorRemember": "1"}, {"deviceIdentifier": str(uuid4())}, {"password": "wrong"},
            {"username": "other@example.invalid"}, {"remember": "1"},
        )]
        invalid.extend({k: v for k, v in request.items() if k != field} for field in FACTOR)
        invalid.append(urlencode(request) + "&twoFactorProvider=0")
        for form in invalid:
            self.challenge()
            self.reject(form)
            self.reject(request)
            self.assertTrue(self.server.account["token"] is None)
        self.challenge()
        self.request(request, 200)

    def test_invalid_transport_spends_the_attempt(self):
        request = {**self.form, **FACTOR}
        for headers in ({"Authorization": ""}, {"Cookie": "fixture"}, {"Content-Type": "text/plain"}):
            self.challenge()
            self.reject(request, **headers)
            self.reject(request)
        self.check_vault(401)

    def test_account_and_device_binding(self):
        self.challenge()
        other = {**self.form, "deviceIdentifier": str(uuid4())}
        self.assertTrue(self.request(other) == CHALLENGE)
        self.reject({**self.form, **FACTOR})
        self.challenge()
        self.server.account["profile"]["id"] = str(uuid4())
        self.reject({**self.form, **FACTOR})
        self.assertTrue(self.server.account["token"] is None)

    def test_deadline_and_idle_cleanup(self):
        start = time.monotonic()
        self.challenge()
        account_id, device, deadline = self.server._challenge
        self.assertTrue(start + 120 <= deadline <= time.monotonic() + 120)
        self.server._challenge = (account_id, device, 0)
        self.reject({**self.form, **FACTOR})
        self.challenge()
        self.server._challenge = (account_id, device, 0)
        self.server.service_actions()
        self.assertTrue(self.server._challenge is None and self.server.account["token"] is None)

    def test_send_grant_independent_and_default_login_unchanged(self):
        self.challenge()
        reply = self.request({"grant_type": "send_access", "client_id": "send",
                              "scope": "api.send.access", "send_id": "x" * 22})
        self.assertTrue(reply.get("send_access_error_type") == "send_id_invalid")
        self.request({**self.form, **FACTOR}, 200)
        self.server.authenticator = False
        self.request(self.form, 200)


if __name__ == "__main__":
    unittest.main()
