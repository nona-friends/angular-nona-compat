"""Account revision contract on the disposable HTTP fixture only."""

import json
import time
import unittest
from http.client import HTTPConnection
from pathlib import Path
from runpy import run_path
from threading import Thread
from unittest.mock import patch


helpers = run_path(str(Path(__file__).with_name("bitwarden-hint.test.py")))
fixture = helpers["fixture"]
REVISION = "/api/accounts/revision-date"
SEALED = "2.YQ==|Yg==|Yw=="
NOTE = {"type": 2, "name": SEALED, "key": SEALED, "secureNote": {"type": 0}}


class RevisionTest(unittest.TestCase):
    def setUp(self):
        self.server = fixture["Fixture"](("127.0.0.1", 0), fixture["Handler"])
        self.addCleanup(self.server.server_close)
        self.before = time.time_ns() // 1_000_000
        account = self.server.account = fixture["registration"](helpers["registration"]())
        status, result = fixture["token"](account, {
            "grant_type": "password", "client_id": "desktop",
            "username": helpers["EMAIL"], "password": "fixture",
        })
        self.assertEqual(status, 200)
        self.authorization = "Bearer " + result["access_token"]
        thread = Thread(target=self.server.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def request(self, method="GET", path=REVISION, body=None, status=200, auth=None):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        headers = {"Content-Type": "application/json"}
        if auth is None:
            auth = self.authorization
        if auth:
            headers["Authorization"] = auth
        try:
            connection.request(method, path, None if body is None else json.dumps(body), headers)
            response = connection.getresponse()
            self.assertEqual(response.status, status)
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            self.assertEqual(response.getheader("Content-Type"), "application/json")
            data = json.loads(response.read())
            if status != 200:
                self.assertTrue(data == {})
            elif path == REVISION:
                self.assertTrue(type(data) is int)
            return data
        finally:
            connection.close()

    def write(self, method, path, body=None, status=200):
        before = self.request()
        result = self.request(method, path, body, status)
        if status == 200:
            self.assertGreater(self.request(), before)
        else:
            self.assertEqual(self.request(), before)
        return result

    def test_epoch_milliseconds_and_stable_reads(self):
        initial = self.request()
        self.assertLessEqual(self.before, initial)
        self.assertLessEqual(initial, time.time_ns() // 1_000_000)
        self.request("GET", "/api/accounts/profile")
        self.request("GET", "/api/sync?excludeDomains=true")
        self.request("POST", helpers["HINT"], {"email": helpers["EMAIL"]}, auth="")
        self.request(body={}, status=400)
        self.assertEqual(self.request(), initial)

    def test_requires_live_bearer(self):
        self.request(auth="", status=401)
        self.request(auth="Bearer invalid", status=401)
        self.server.account["expires_at"] = 0
        self.request(status=401)

    def test_mutations_and_failed_edits_with_stalled_clock(self):
        # Do not wait for wall-clock ticks or change the monotonic session clock.
        with patch.object(time, "time_ns", return_value=self.before * 1_000_000):
            folder = self.write("POST", "/api/folders", {"name": SEALED})
            item = self.write("POST", "/api/ciphers", {**NOTE, "folderId": folder["id"]})
            path = "/api/ciphers/" + item["id"]
            before = self.request()
            self.request("GET", path)
            self.assertEqual(self.request(), before)
            self.write("PUT", path, {**NOTE, "favorite": True, "lastKnownRevisionDate": item["revisionDate"]})
            self.write("PUT", path, {**NOTE, "lastKnownRevisionDate": item["revisionDate"]}, 409)
            self.write("PUT", path + "/delete", {})
            self.write("PUT", path + "/restore", {})
            self.write("DELETE", path)
            self.write("DELETE", path, status=404)
            self.write("DELETE", "/api/folders/" + folder["id"])

    def test_send_and_atomic_import(self):
        send = self.write("POST", "/api/sends", {
            "name": SEALED, "type": 0, "key": SEALED, "text": {"text": SEALED},
            "disabled": False, "deletionDate": "2030-01-01T00:00:00Z",
        })
        self.write("DELETE", "/api/sends/" + send["id"])
        item = {**NOTE, "encryptedFor": self.server.account["profile"]["id"]}
        batch = {"folders": [], "folderRelationships": [], "ciphers": [item]}
        self.write("POST", "/api/ciphers/import", {**batch, "ciphers": [item, {}]}, 400)
        self.write("POST", "/api/ciphers/import", batch)
        self.write("POST", "/api/ciphers/import", batch, 400)

    def test_organization_and_collection_changes(self):
        team = self.write("POST", "/api/fixture/organizations", {
            "key": SEALED, "keys": {"publicKey": "fixture", "encryptedPrivateKey": SEALED},
        })
        path = "/api/organizations/" + team["id"] + "/collections"
        member = {"id": team["organizationUserId"], "manage": True, "readOnly": False, "hidePasswords": False}
        body = {"name": SEALED, "groups": [], "users": [member]}
        collection = self.write("POST", path, body)
        path += "/" + collection["id"]
        self.write("PUT", path, {**body, "users": [{**member, "manage": False}]}, 403)
        self.write("PUT", path, {**body, "name": "2.ZA==|ZQ==|Zg=="})
        self.write("DELETE", path)


if __name__ == "__main__":
    unittest.main()
