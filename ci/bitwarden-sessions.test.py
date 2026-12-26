"""Authenticated history of successful synthetic Desktop logins on loopback."""

import json
import unittest
from datetime import datetime
from http.client import HTTPConnection
from pathlib import Path
from runpy import run_path
from uuid import UUID, uuid4


auth = run_path(str(Path(__file__).with_name("bitwarden-authenticator.test.py")))
DEVICES = "/api/devices"
LOOKUP = DEVICES + "/identifier/"


def deactivate(device_id):
    return DEVICES + "/" + device_id + "/deactivate"


class DeviceHistoryTest(unittest.TestCase):
    post = auth["AuthenticatorTest"].post
    register = auth["AuthenticatorTest"].register
    request = auth["AuthenticatorTest"].request
    check_vault = auth["AuthenticatorTest"].check_vault

    def setUp(self):
        auth["AuthenticatorTest"].setUp(self)
        self.server.authenticator = False
        self.identifier = self.form["deviceIdentifier"]

    def login(self, identifier):
        form = {**self.form, "deviceIdentifier": identifier,
                "deviceName": "discarded synthetic label", "deviceType": "0"}
        return self.request(form, 200)["access_token"]

    def api(self, token, path=DEVICES, status=200, method="GET", body=None):
        headers = {"Authorization": "Bearer " + token} if token else {}
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            connection.request(method, path, body, headers)
            reply = connection.getresponse()
            self.assertEqual(reply.status, status)
            self.assertEqual(reply.getheader("Cache-Control"), "no-store")
            raw = reply.read()
            if status == 204:
                self.assertTrue(not raw and reply.getheader("Content-Length") is None)
                return
            self.assertEqual(reply.getheader("Content-Type"), "application/json")
            if status != 200:
                self.assertTrue(raw == b"{}")
                return
            return json.loads(raw)
        finally:
            connection.close()

    def history(self, token):
        response = self.api(token)
        self.assertTrue(set(response) == {"object", "data", "continuationToken"} and
                        response["object"] == "list" and response["continuationToken"] is None)
        return response["data"]

    def test_only_current_lookup_and_past_deactivation(self):
        initial = self.login(self.identifier)
        first, = self.history(initial)
        self.assertEqual(UUID(first["id"]).version, 4)
        self.assertTrue(first["id"] != self.identifier and first == self.api(initial, LOOKUP + self.identifier))
        created = first["creationDate"]
        self.assertTrue(datetime.fromisoformat(created).tzinfo is not None)
        self.assertTrue(first == {
            "id": first["id"], "identifier": self.identifier, "userId": self.server.account["profile"]["id"],
            "name": "LinuxDesktop", "type": 8, "isTrusted": False,
            "creationDate": created, "lastActivityDate": created, "revisionDate": created,
            "devicePendingAuthRequest": None, "encryptedUserKey": None, "encryptedPublicKey": None,
        })
        other = str(uuid4())
        active = self.login(other)
        current, previous = self.history(active)
        self.assertTrue(previous == first and current == self.api(active, LOOKUP + other))
        self.api(active, LOOKUP + self.identifier, 404)
        self.api(active, LOOKUP + current["id"], 404)
        self.api(active, LOOKUP + other + "?extra=1", 404)
        self.api(active, deactivate(current["id"]), 403, "POST")
        self.api(active, deactivate(self.identifier), 404, "POST")
        self.api(active, deactivate(str(uuid4())), 404, "POST")
        target = deactivate(first["id"])
        self.api(active, target, 400, "POST", b"{}")
        self.api(active, target, 404, "DELETE")
        self.assertTrue(self.history(active) == [current, first])
        self.api(active, target, 204, "POST")
        self.api(active, target, 404, "POST")
        self.assertTrue(self.history(active) == [current])
        self.check_vault(200, active)

    def test_each_route_requires_the_live_bearer(self):
        stale = self.login(self.identifier)
        prior, = self.history(stale)
        other = str(uuid4())
        current = self.login(other)
        routes = [("GET", DEVICES), ("GET", LOOKUP + other), ("POST", deactivate(prior["id"]))]
        for token in (None, "invalid", stale):
            for method, path in routes:
                self.api(token, path, 401, method)
        self.assertEqual(len(self.history(current)), 2)
        self.server.account["expires_at"] = 0
        for method, path in routes:
            self.api(current, path, 401, method)

    def test_no_history_before_final_challenge(self):
        initial = self.login(str(uuid4()))
        before = self.history(initial)
        self.request({**self.form, "password": "wrong"})
        self.server.new_device = self.server.authenticator = True
        self.request(self.form)
        verified = {**self.form, "newDeviceOtp": "369258"}
        self.request(verified)
        self.assertTrue(self.history(initial) == before)
        self.request({**verified, **auth["FACTOR"], "twoFactorToken": "000000"})
        self.assertTrue(self.history(initial) == before)
        self.request(self.form)
        self.request(verified)
        current = self.request({**verified, **auth["FACTOR"]}, 200)["access_token"]
        self.api(initial, status=401)
        self.assertTrue(self.history(current) == [self.api(current, LOOKUP + self.identifier), *before])

    def test_legacy_and_invalid_identifiers_do_not_inherit_the_previous_device(self):
        original = self.login(self.identifier)
        first, = self.history(original)
        self.form.pop("deviceIdentifier")
        for value in (None, "", "not-a-uuid", str(UUID(int=0)), str(uuid4()).replace("-", "")):
            token = self.request(self.form, 200)["access_token"] if value is None else self.login(value)
            self.assertTrue(self.history(token) == [first])
            self.api(token, LOOKUP + self.identifier, 404)
            self.api(token, deactivate(first["id"]), 403, "POST")
        self.check_vault(200, token)

    def test_repeat_login_refreshes_in_place_and_eviction_uses_last_activity(self):
        keys = [str(uuid4()) for _ in range(33)]
        first, = self.history(self.login(keys[0]))
        for key in keys[1:32]:
            self.login(key)
        refreshed = self.history(self.login(keys[0]))[0]
        self.assertTrue(refreshed["id"] == first["id"] and refreshed["creationDate"] == first["creationDate"] and
                        refreshed["revisionDate"] == refreshed["lastActivityDate"] > first["lastActivityDate"])
        rows = self.history(self.login(keys[-1]))
        self.assertTrue([row["identifier"] for row in rows] == [keys[-1], keys[0], *reversed(keys[2:32])])
        self.assertEqual(len({row["id"] for row in rows}), 32)


if __name__ == "__main__":
    unittest.main()
