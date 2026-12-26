"""Recipient-only Send contract using synthetic, opaque envelope placeholders."""

import unittest
from datetime import UTC, datetime, timedelta
from email.message import Message
from pathlib import Path
from runpy import run_path
from unittest.mock import patch
from uuid import uuid4

from bitwarden_send_access import expire_grants, issue, redeem


helpers = run_path(str(Path(__file__).with_name("bitwarden-hint.test.py")))
fixture = helpers["fixture"]
SEALED = "2.YQ==|Yg==|Yw=="


def form_headers():
    headers = Message()
    headers["Content-Type"] = "application/x-www-form-urlencoded; charset=utf-8"
    return headers


def bearer(value):
    headers = Message()
    headers["Authorization"] = "Bearer " + value
    headers["Content-Length"] = "0"
    return headers


class SendAccessTest(unittest.TestCase):
    def setUp(self):
        self.account = fixture["registration"](helpers["registration"]())
        self.account["token"] = "owner-fixture"
        self.row = self.add_send()
        self.form = {"grant_type": "send_access", "client_id": "send",
                     "scope": "api.send.access", "send_id": self.row["accessId"]}

    def add_send(self):
        row = fixture["text_send"]({
            "type": 0, "authType": 2, "name": SEALED, "key": "2.ZA==|ZQ==|Zg==",
            "text": {"text": SEALED, "hidden": True}, "notes": "2.Zw==|aA==|aQ==",
            "disabled": False, "hideEmail": False,
            "deletionDate": (datetime.now(UTC) + timedelta(days=1)).isoformat(),
        }, {})
        row.update(id=str(uuid4()), revisionDate=fixture["timestamp"]())
        self.account["sends"][row["id"]] = row
        return row

    def grant(self):
        status, reply = issue(self.account, self.form, form_headers())
        self.assertEqual(status, 200)
        self.assertTrue(set(reply) == {"access_token", "expires_in", "scope", "token_type"})
        self.assertTrue(reply["expires_in"] == 300 and reply["scope"] == "api.send.access")
        self.assertTrue(reply["token_type"] == "Bearer" and reply["access_token"] != self.account["token"])
        return bearer(reply["access_token"])

    def test_one_time_projection_and_limit(self):
        self.row["maxAccessCount"] = 1
        revision = self.account["revision_ms"]
        headers = self.grant()
        self.assertEqual(self.account["revision_ms"], revision)
        status, data = redeem(self.account, headers)
        self.assertEqual(status, 200)
        self.assertTrue(data == {
            "id": self.row["accessId"], "type": 0, "name": SEALED,
            "text": {"text": SEALED, "hidden": True}, "expirationDate": None,
        })
        self.assertGreater(self.account["revision_ms"], revision)
        revision = self.account["revision_ms"]
        self.assertEqual(redeem(self.account, headers)[0], 401)
        self.assertEqual(issue(self.account, self.form, form_headers())[0], 400)
        self.assertEqual(self.row["accessCount"], 1)
        self.assertEqual(self.account["revision_ms"], revision)
        self.assertTrue(self.account["token"] == "owner-fixture")

    def test_rejects_other_grants_credentials_and_bodies(self):
        for change in ({"grant_type": "password"}, {"client_id": "desktop"}, {"scope": "api"},
                       {"send_id": self.row["id"]}, {"password_hash_b64": "fixture"}, {"email": ""}):
            self.assertEqual(issue(self.account, {**self.form, **change}, form_headers())[0], 400)
        for field in ("authorization", "CoOkIe", "Transfer-Encoding"):
            headers = form_headers()
            headers[field] = ""
            self.assertEqual(issue(self.account, self.form, headers)[0], 400)
        headers = self.grant()
        for invalid in (Message(), bearer(self.account["token"]), bearer("invalid")):
            self.assertEqual(redeem(self.account, invalid)[0], 401)
        headers.replace_header("Content-Length", "1")
        self.assertEqual(redeem(self.account, headers)[0], 400)
        headers.replace_header("Content-Length", "0")
        for field in ("Cookie", "Transfer-Encoding", "Content-Length", "Authorization"):
            headers[field] = "1"
            self.assertIn(redeem(self.account, headers)[0], (400, 401))
            del headers[field]
        self.assertEqual(self.row["accessCount"], 0)

    def test_expiry_and_replacement_are_scoped_to_one_send(self):
        other = self.add_send()
        first = self.grant()
        with patch("bitwarden_send_access.time.monotonic", return_value=100):
            second = self.grant()
            self.assertEqual(redeem(self.account, first)[0], 401)
        with patch("bitwarden_send_access.time.monotonic", return_value=400):
            expire_grants(self.account)
            self.assertFalse(self.account["_send_grants"])
            self.assertEqual(redeem(self.account, second)[0], 401)
        first = self.grant()
        self.form["send_id"] = other["accessId"]
        second = self.grant()
        self.assertEqual(redeem(self.account, first)[0], 200)
        self.assertEqual(other["accessCount"], 0)
        self.assertEqual(redeem(self.account, second)[0], 200)
        self.assertEqual(other["accessCount"], 1)

    def test_access_rechecked_at_redemption(self):
        past = (datetime.now(UTC) - timedelta(seconds=1)).isoformat()
        for change in ({"disabled": True}, {"deletionDate": past}, {"expirationDate": past},
                       {"maxAccessCount": 1, "accessCount": 1}, {"authType": 0}, {"authType": 1},
                       {"type": False}, {"type": 1}, {"type": 2}, {"password": "fixture"}, {"emails": []}):
            original = self.row.copy()
            headers = self.grant()
            self.row.update(change)
            revision = self.account["revision_ms"]
            self.assertEqual(redeem(self.account, headers)[0], 404)
            self.assertEqual(issue(self.account, self.form, form_headers())[0], 400)
            self.assertEqual(self.account["revision_ms"], revision)
            self.row.clear()
            self.row.update(original)
            self.assertEqual(redeem(self.account, headers)[0], 401)

    def test_edit_and_delete_revoke_pending_grants(self):
        headers = self.grant()
        self.row["revisionDate"] = fixture["timestamp"](self.row["revisionDate"])
        self.assertEqual(redeem(self.account, headers)[0], 404)
        headers = self.grant()
        del self.account["sends"][self.row["id"]]
        self.assertEqual(redeem(self.account, headers)[0], 401)
        self.assertEqual(issue(self.account, self.form, form_headers())[0], 400)
        self.assertEqual(self.row["accessCount"], 0)


if __name__ == "__main__":
    unittest.main()
