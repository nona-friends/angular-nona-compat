"""Synthetic My Items permissions on the disposable loopback server."""

import unittest
from pathlib import Path
from runpy import run_path
from uuid import UUID, uuid4


revision = run_path(str(Path(__file__).with_name("bitwarden-revision.test.py")))
NOTE, SEALED = revision["NOTE"], revision["SEALED"]
OTHER = "2.ZA==|ZQ==|Zg=="
TEAM = {"key": SEALED, "keys": {"publicKey": "fixture", "encryptedPrivateKey": SEALED}}
TEAMS = "/api/fixture/organizations"
CIPHERS = "/api/ciphers"


class MyItemsTest(unittest.TestCase):
    # Reuse authenticated requests and check the revision stays put on failure.
    request = revision["RevisionTest"].request
    write = revision["RevisionTest"].write

    def setUp(self):
        revision["RevisionTest"].setUp(self)
        self.org, self.mine, self.shared = (str(uuid4()) for _ in range(3))
        self.managed = {"id": self.org, "myItemsId": self.mine, "sharedId": self.shared,
                        "myItems": SEALED, "shared": OTHER}
        self.cipher = {**NOTE, "organizationId": self.org}

    def sync(self):
        return self.request("GET", "/api/sync?excludeDomains=true")

    def enroll(self):
        team = self.write("POST", TEAMS, {**TEAM, "managed": self.managed})
        self.assertEqual(team["id"], self.org)
        data = self.sync()
        rows = {row["type"]: row for row in data["collections"] if row["organizationId"] == self.org}
        self.assertTrue(rows[1]["id"] == self.mine and rows[1]["name"] == SEALED and
                        rows[0]["id"] == self.shared and rows[0]["name"] == OTHER)
        return data

    def test_supplied_ids_are_canonical_and_unused(self):
        owner = self.write("POST", TEAMS, TEAM)
        path = "/api/organizations/" + owner["id"] + "/collections"
        user = {"id": owner["organizationUserId"], "manage": True, "readOnly": False, "hidePasswords": False}
        folder = self.write("POST", path, {"name": SEALED, "groups": [], "users": [user]})
        old = self.write("POST", CIPHERS, NOTE)
        before = self.sync()
        for field in ("id", "myItemsId", "sharedId"):
            missing = {**self.managed}
            del missing[field]
            self.write("POST", TEAMS, {**TEAM, "managed": missing}, 400)
            for malformed in (None, str(uuid4()).replace("-", ""), str(UUID(int=1))):
                self.write("POST", TEAMS, {**TEAM, "managed": {**self.managed, field: malformed}}, 400)
            for collision in (self.org, self.mine, self.shared, owner["id"], owner["organizationUserId"],
                              before["profile"]["id"], folder["id"], old["id"]):
                if collision != self.managed[field]:
                    self.write("POST", TEAMS, {**TEAM, "managed": {**self.managed, field: collision}}, 409)
        self.assertTrue(self.sync() == before)

    def test_atomic_membership_and_stable_policy(self):
        owner = self.write("POST", TEAMS, TEAM)
        for patch in ({"myItems": "unsealed"}, {"shared": "unsealed"}, {"users": []}):
            self.write("POST", TEAMS, {**TEAM, "managed": {**self.managed, **patch}}, 400)
        before = self.sync()
        self.assertTrue(not before["collections"] and "policies" not in before)
        data = self.enroll()
        original, member = data["profile"]["organizations"]
        self.assertTrue(original == before["profile"]["organizations"][0])
        self.assertTrue(member["type"] == 2 and member["status"] == 2 and member["useMyItems"] and
                        member["usePolicies"] and not member["isProviderUser"] and not member["limitItemDeletion"]
                        and member["limitCollectionCreation"] and member["limitCollectionDeletion"])
        policy, = data["policies"]
        self.assertEqual(UUID(policy["id"]).version, 4)
        self.assertTrue(policy["organizationId"] == self.org and policy["enabled"] and policy["type"] == 5
                        and policy["data"] == {"enableIndividualItemsTransfer": False} and policy["revisionDate"])
        self.assertTrue(all("defaultUserCollectionEmail" not in row and not row["manage"] and
                            not row["readOnly"] and not row["hidePasswords"] and not row["hasEnabledAccessRule"]
                            for row in data["collections"]))
        second = {**self.managed, "id": str(uuid4()), "myItemsId": str(uuid4()), "sharedId": str(uuid4())}
        self.write("POST", TEAMS, {**TEAM, "managed": second}, 409)
        for team, status in ((member, 404), (owner, 200)):
            path = "/api/organizations/" + team["id"] + "/collections"
            user = {"id": team["organizationUserId"], "manage": True, "readOnly": False, "hidePasswords": False}
            self.write("POST", path, {"name": SEALED, "groups": [], "users": [user]}, status)
        path = "/api/organizations/" + self.org + "/collections/" + self.mine
        self.write("PUT", path, {}, 404)
        self.write("DELETE", path, status=404)
        self.assertTrue(self.sync()["policies"] == data["policies"])

    def test_existing_personal_transfer_and_assignments(self):
        old = self.write("POST", CIPHERS, NOTE)
        self.enroll()
        path = CIPHERS + "/" + old["id"]
        self.write("POST", CIPHERS, NOTE, 403)
        self.write("PUT", path, {**NOTE, "favorite": True})
        self.write("PUT", path, self.cipher, 403)
        transfer = {"cipher": self.cipher, "collectionIds": [self.mine]}
        self.write("PUT", path + "/share", transfer)
        self.write("PUT", path + "/share", transfer, 409)
        change = path + "/shared-folders_v2"
        self.write("PUT", change, {"sharedFolderIds": [self.mine, self.shared]})
        self.write("PUT", change, {"sharedFolderIds": [self.shared]})
        for ids in ([self.mine], [self.shared, self.mine], [str(uuid4())]):
            self.write("PUT", change, {"sharedFolderIds": ids}, 403)
        self.assertEqual(self.request("GET", path)["collectionIds"], [self.shared])
        self.write("PUT", path, self.cipher)
        self.write("PUT", path + "/delete")
        self.write("PUT", path + "/restore")
        self.write("DELETE", path)
        self.write("POST", CIPHERS + "/create", transfer)
        self.write("POST", CIPHERS + "/create", {**transfer, "collectionIds": [self.shared]})

    def test_grants_bound_to_member_and_issued_ids(self):
        self.enroll()
        account = self.server.account
        other = str(uuid4())
        account["collections"][other] = {**account["collections"][self.mine], "id": other}
        body = {"cipher": self.cipher, "collectionIds": [other]}
        self.write("POST", CIPHERS + "/create", body, 403)
        body["collectionIds"] = [self.mine]
        team = account["profile"]["organizations"][0]
        for key, value in (("organizationUserId", other), ("type", 0), ("enabled", False), ("usePolicies", False)):
            original = team[key]
            team[key] = value
            self.write("POST", CIPHERS + "/create", body, 403)
            team[key] = original

    def test_targeted_import_only(self):
        user = self.enroll()["profile"]["id"]
        batch = {"folders": [], "folderRelationships": [], "ciphers": [{**NOTE, "encryptedFor": user}]}
        self.write("POST", CIPHERS + "/import", batch, 403)
        path = CIPHERS + "/import-organization?organizationId=" + self.org
        target = {"id": self.mine, "name": SEALED, "groups": [], "users": []}
        batch.update(ciphers=[{**self.cipher, "encryptedFor": user}], collections=[target],
                     collectionRelationships=[{"key": 0, "value": 0}])
        self.write("POST", path, batch, 403)
        owner = self.write("POST", TEAMS, TEAM)
        self.write("POST", path, batch, 403)
        folders = "/api/organizations/" + owner["id"] + "/collections"
        member = {"id": owner["organizationUserId"], "manage": True, "readOnly": False, "hidePasswords": False}
        folder = self.write("POST", folders, {"name": SEALED, "groups": [], "users": [member]})
        row = self.server.account["collections"][folder["id"]]
        row["manage"] = False
        self.write("POST", path, batch, 403)
        row["manage"] = True
        for patch in ({"name": OTHER}, {"id": self.shared, "name": OTHER}, {"id": str(uuid4())}):
            self.write("POST", path, {**batch, "collections": [{**target, **patch}]}, 403)
        self.write("POST", path, {**batch, "collections": [{**target, "users": [{}]}]}, 400)
        self.write("POST", path, {**batch, "collectionRelationships": []}, 400)
        self.assertFalse(self.sync()["ciphers"])
        self.write("POST", path, batch)
        item, = self.sync()["ciphers"]
        self.assertTrue(item["organizationId"] == self.org and item["collectionIds"] == [self.mine])
        self.write("DELETE", folders + "/" + folder["id"])
        self.write("POST", path, batch, 403)


if __name__ == "__main__":
    unittest.main()
