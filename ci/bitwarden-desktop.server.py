"""In-memory HTTP fixture for one synthetic SDK account. Never run by the app.

This checks request shapes and opaque envelopes only. It is not an identity
provider, a cryptographic verifier or an implementation of the Bitwarden server.
"""

import argparse
import base64
import json
import re
import secrets
import time
import uuid
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import NamedTuple
from urllib.parse import parse_qs

from bitwarden_send_access import expire_grants, issue, redeem


LIMIT = 8 * 1024 * 1024
SESSION_SECONDS = 3600
VERIFICATION_SECONDS = 300
CHALLENGE_SECONDS = 120
DEVICE_LIMIT = 32
DEVICE_UUID = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
DEVICE_LOOKUP = re.compile(r"/api/devices/identifier/(" + DEVICE_UUID.pattern + ")")
DEVICE_DEACTIVATE = re.compile(r"/api/devices/(" + DEVICE_UUID.pattern + ")/deactivate")
AUTHENTICATOR_FIELDS = {"twoFactorToken", "twoFactorProvider", "twoFactorRemember"}
LOGIN_FIELDS = {"grant_type", "client_id", "scope", "username", "password",
                "deviceIdentifier", "deviceName", "deviceType"}
INVALID_LOGIN = {"error": "invalid_grant", "error_description": "Invalid fixture credentials"}
KDF = {"kdfType": 0, "iterations": 600000}
TEST_EMAIL = re.compile(r"[a-z0-9_-]{1,32}@example\.invalid")
TEST_HINT = "Synthetic reminder"
KINDS = ("login", "secureNote", "card", "identity", "sshKey", "bankAccount",
         "driversLicense", "passport")
RESOURCE = re.compile(r"/api/(sends|ciphers|folders)(?:/([a-f0-9-]{36})(?:/(delete|restore|share|shared-folders_v2))?)?")
COLLECTION = re.compile(r"/api/organizations/([a-f0-9-]{36})/collections(?:/([a-f0-9-]{36}))?")
ORG_IMPORT = re.compile(r"/api/ciphers/import-organization\?organizationId=([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})")
# CipherRequest fields for the five importable types, and the pinned clients'
# LoginLinkedId, CardLinkedId and IdentityLinkedId (linked-id-type.enum.ts).
IMPORT_DETAILS = {
    "login": {"username", "password", "totp", "passwordRevisionDate", "autofillOnPageLoad",
              "httpAuthenticationEnabled", "uri", "uris", "fido2Credentials"},
    "secureNote": {"type"},
    "card": {"cardholderName", "number", "brand", "expMonth", "expYear", "code"},
    "identity": {"title", "firstName", "middleName", "lastName", "username", "company", "email",
                 "phone", "ssn", "passportNumber", "licenseNumber", "address1", "address2", "address3",
                 "city", "state", "postalCode", "country"},
    "sshKey": {"privateKey", "publicKey", "keyFingerprint"},
}
IMPORT_LINKS = {"login": range(100, 102), "card": range(300, 306), "identity": range(400, 419)}
IMPORT_FIELDS = {"encryptedFor", "encryptedByKeyId", "type", "organizationId", "name", "notes",
                 "favorite", "reprompt", "key", "data", "fields", "passwordHistory", "attachments",
                 "attachments2", "lastKnownRevisionDate", "archivedDate", *IMPORT_DETAILS}


def require(condition):
    if not condition:
        raise ValueError()


def unique_fields(pairs):
    fields = dict(pairs)
    require(len(fields) == len(pairs))
    return fields


def opaque(value):
    require(isinstance(value, str) and value and "ONLY_SYNTHETIC_" not in value)
    return value


def sealed(value):
    # EncString tags and field counts are structural checks, not authentication.
    tag, _, body = opaque(value).partition(".")
    parts = body.split("|")
    require(len(parts) == {"0": 2, "2": 3, "7": 1}.get(tag))
    require(all(re.fullmatch(r"[A-Za-z0-9_+/-]+=*", part) for part in parts))
    return value


def sealed_blob(value):
    # sdk-internal e5d44db, bitwarden-vault/src/cipher/blob/sealed.rs:
    # Cipher.data carries the serialized SealedCipherBlob, not a bare EncString.
    blob = json.loads(opaque(value), object_pairs_hook=unique_fields)
    require(isinstance(blob, dict) and set(blob) == {"format_version", "wrapped_cek", "envelope"})
    require(type(blob["format_version"]) is int and blob["format_version"] == 1)
    sealed(blob["wrapped_cek"])
    require(base64.b64decode(opaque(blob["envelope"]), validate=True))
    return value


def timestamp(previous=None):
    # The pinned V2 edit conversion uses SecondsFormat::Secs in cipher.rs.
    # Issue unique whole-second revisions so rapid edits still use exact CAS.
    now = datetime.now(UTC).replace(microsecond=0)
    if previous:
        now = max(now, datetime.fromisoformat(previous) + timedelta(seconds=1))
    return now.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def date(value):
    require(datetime.fromisoformat(value).tzinfo is not None)
    return value


def registration(body):
    email = body["email"]
    require(TEST_EMAIL.fullmatch(email))
    hint = body.get("masterPasswordHint")
    require(hint is None or hint == TEST_HINT)
    auth = body["masterPasswordAuthentication"]
    unlock = body["masterPasswordUnlock"]
    require(auth["kdf"] == unlock["kdf"] == KDF)
    require(opaque(auth["salt"]) == unlock["salt"])
    verifier = opaque(auth["masterPasswordAuthenticationHash"])
    require(verifier.isascii())
    keys = body["accountKeys"]
    require("ONLY_SYNTHETIC_" not in json.dumps(keys))
    sealed(keys["publicKeyEncryptionKeyPair"]["wrappedPrivateKey"])
    sealed(keys["signatureKeyPair"]["wrappedSigningKey"])
    opaque(keys["securityState"]["securityState"])
    option = {
        "Kdf": {"KdfType": KDF["kdfType"], "Iterations": KDF["iterations"]},
        "Salt": unlock["salt"],
        "MasterKeyEncryptedUserKey": sealed(unlock["masterKeyWrappedUserKey"]),
        "ContainedKeyId": unlock["containedKeyId"],
    }
    snapshot = {field: keys[field] for field in ("publicKeyEncryptionKeyPair", "signatureKeyPair", "securityState")}
    return {
        "profile": {"id": str(uuid.uuid4()), "email": email, "organizations": [], "accountKeys": snapshot},
        "verifier": verifier, "keys": keys, "unlock": option, "token": None, "has_hint": hint is not None,
        "revision_ms": time.time_ns() // 1_000_000,
        "devices": {}, "current_device": None,
        "sends": {}, "ciphers": {}, "folders": {}, "collections": {},
    }


def valid_login(account, form):
    user = form.get("username", form.get("email", "")).strip().lower()
    password = form.get("password", "")
    return (account and form.get("grant_type") == "password" and form.get("client_id") == "desktop"
            and user == account["profile"]["email"] and password.isascii()
            and secrets.compare_digest(password, account["verifier"]))


def token(account, form):
    if not valid_login(account, form):
        return 400, INVALID_LOGIN
    return issue_session(account, form.get("deviceIdentifier"))


def remember_device(account, identifier):
    # A successful legacy fixture login can lack a device. Never associate
    # its new bearer with the previous login's identifier.
    account["current_device"] = None
    if not (isinstance(identifier, str) and DEVICE_UUID.fullmatch(identifier)
            and uuid.UUID(identifier).version in range(1, 9)):
        return
    devices = account["devices"]
    # Keep client identifiers and server-issued database IDs distinct.
    if any(row["id"] == identifier for row in devices.values()):
        return
    now = datetime.now(UTC)
    if devices:
        latest = next(reversed(devices.values()))["lastActivityDate"]
        now = max(now, datetime.fromisoformat(latest) + timedelta(milliseconds=1))
    activity = now.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    previous = devices.pop(identifier, None)
    # Mirror DeviceResponse without trusting client names, platform hints or
    # credentials. This bounded history grants no additional live sessions.
    devices[identifier] = {
        "id": previous["id"] if previous else str(uuid.uuid4()),
        "userId": account["profile"]["id"], "identifier": identifier,
        "name": "LinuxDesktop", "type": 8, "isTrusted": False,
        "creationDate": previous["creationDate"] if previous else activity,
        "revisionDate": activity, "lastActivityDate": activity,
        "encryptedUserKey": None, "encryptedPublicKey": None, "devicePendingAuthRequest": None,
    }
    account["current_device"] = identifier
    if len(devices) > DEVICE_LIMIT:
        del devices[next(iter(devices))]


def issue_session(account, identifier=None):
    # One opaque session per login. A new login invalidates the previous session.
    remember_device(account, identifier)
    account["token"] = secrets.token_urlsafe(32)
    account["expires_at"] = time.monotonic() + SESSION_SECONDS
    return 200, {
        "access_token": account["token"], "token_type": "Bearer",
        "expires_in": SESSION_SECONDS, "scope": "api offline_access",
        "AccountKeys": account["keys"], "Kdf": KDF["kdfType"], "KdfIterations": KDF["iterations"],
        "UserDecryptionOptions": {"HasMasterPassword": True, "MasterPasswordUnlock": account["unlock"]},
    }


class ManagedMembership(NamedTuple):
    # Issued only by the private fixture route. A collection type or a feature
    # flag in a sync record is not evidence of a grant to this particular user.
    organization: str
    user: str
    member: str
    my_items: str
    shared: str
    policy_id: str
    revision: str


def create_team(account, body):
    # This private fixture route deliberately has no billing or membership API.
    teams = account["profile"]["organizations"]
    if len(teams) >= 3:
        return 409, {}
    require(set(body) in ({"key", "keys"}, {"key", "keys", "managed"}))
    pair = body["keys"]
    require(isinstance(pair, dict) and set(pair) == {"publicKey", "encryptedPrivateKey"})
    # The SDK supplies opaque values. Only the member's wrapped key is needed for sync.
    opaque(pair["publicKey"])
    opaque(pair["encryptedPrivateKey"])
    team = {
        "id": str(uuid.uuid4()), "name": f"Test team {len(teams) + 1}",
        "userId": account["profile"]["id"], "organizationUserId": str(uuid.uuid4()),
        "status": 2, "type": 0, "enabled": True, "hasPublicAndPrivateKeys": True,
        "usePasswordManager": True, "key": opaque(body["key"]), "permissions": {},
        "limitCollectionCreation": False, "limitCollectionDeletion": False,
        "limitItemDeletion": False, "useMyItems": False,
    }
    if "managed" in body:
        request = body["managed"]
        require(isinstance(request, dict) and set(request) == {"id", "myItemsId", "sharedId", "myItems", "shared"})
        org_id = request["id"]
        # The SDK client binds the encrypted names to these three IDs. Keep
        # them unchanged and reject any collision before publishing the grant.
        supplied = (org_id, request["myItemsId"], request["sharedId"])
        for value in supplied:
            require(isinstance(value, str))
            identifier = uuid.UUID(value)
            require(str(identifier) == value and identifier.version == 4)
        policy_id = str(uuid.uuid4())
        issued = {*supplied, team["organizationUserId"], policy_id}
        if ("managed" in account or len(issued) != 5 or team["userId"] in issued or
                any(other["id"] in issued or other["organizationUserId"] in issued for other in teams) or
                any(not issued.isdisjoint(account[table]) for table in ("ciphers", "sends", "folders", "collections"))):
            return 409, {}
        team.update(id=org_id, type=2, useMyItems=True, usePolicies=True, isProviderUser=False,
                    limitCollectionCreation=True, limitCollectionDeletion=True)
        grant = ManagedMembership(org_id, team["userId"], team["organizationUserId"],
                                  request["myItemsId"], request["sharedId"], policy_id, timestamp())
        # Validate both opaque names before adding either collection.
        rows = {
            key: {"object": "collectionDetails", "id": key, "organizationId": org_id,
                  "type": kind, "name": sealed(request[field]), "manage": False,
                  "readOnly": False, "hidePasswords": False, "hasEnabledAccessRule": False}
            for key, kind, field in ((grant.my_items, 1, "myItems"), (grant.shared, 0, "shared"))
        }
        account["collections"].update(rows)
        account["managed"] = grant
    teams.append(team)
    return 200, {field: team[field] for field in ("id", "name", "organizationUserId")}


def owner_team(account, org_id):
    if "managed" in account and account["managed"].organization == org_id:
        return None
    profile = account["profile"]
    return next((team for team in profile["organizations"]
                 if team["id"] == org_id and team["userId"] == profile["id"]
                 and team["enabled"] and team["status"] == 2 and team["type"] == 0), None)


def write_collection(account, method, org_id, collection_id, body):
    team = owner_team(account, org_id)
    rows = account["collections"]
    if not team or (collection_id and rows.get(collection_id, {}).get("organizationId") != org_id):
        return 404, {}
    if method == "DELETE" and collection_id:
        # Trashed items can still be restored, so they keep their assignments too.
        if any(collection_id in row["collectionIds"] for row in account["ciphers"].values()):
            return 409, {}
        del rows[collection_id]
        return 200, {}
    if not ((method == "POST" and not collection_id) or (method == "PUT" and collection_id)):
        return 405, {}
    require(set(body) == {"name", "groups", "users"} and body["groups"] == [])
    require(isinstance(body["users"], list) and len(body["users"]) == 1)
    member = body["users"][0]
    require(isinstance(member, dict) and set(member) == {"id", "manage", "readOnly", "hidePasswords"})
    if not (member["id"] == team["organizationUserId"] and member["manage"] is True and
            member["readOnly"] is False and member["hidePasswords"] is False):
        return 403, {}
    row = {
        "object": "collectionDetails", "id": collection_id or str(uuid.uuid4()),
        "organizationId": org_id, "name": sealed(body["name"]), "type": 0,
        "manage": True, "readOnly": False, "hidePasswords": False, "hasEnabledAccessRule": False,
    }
    rows[row["id"]] = row
    return 200, {**row, "object": "collectionAccessDetails", "assigned": True, "unmanaged": False,
                 "groups": [], "users": [member]}


def assigned_collections(account, org_id, ids):
    require(isinstance(ids, list) and ids and all(isinstance(i, str) for i in ids))
    require(len(set(ids)) == len(ids))
    grant = account.get("managed")
    if grant and org_id == grant.organization:
        profile = account["profile"]
        team = next((row for row in profile["organizations"] if row["id"] == org_id), None)
        if not (team and team["userId"] == profile["id"] == grant.user and
                team["organizationUserId"] == grant.member and team["status"] == 2 and team["type"] == 2 and
                team["enabled"] is True and team["hasPublicAndPrivateKeys"] is True and team["usePasswordManager"] is True and
                team["useMyItems"] is True and team["usePolicies"] is True and team["isProviderUser"] is False and
                team["limitCollectionCreation"] is True and team["limitCollectionDeletion"] is True and
                team["limitItemDeletion"] is False and team["permissions"] == {}):
            return False
        issued = {grant.my_items: 1, grant.shared: 0}
        for key in ids:
            row = account["collections"].get(key)
            if not (row and key in issued and row["id"] == key and row["organizationId"] == org_id and
                    row["object"] == "collectionDetails" and row.get("defaultUserCollectionEmail") is None and
                    type(row["type"]) is int and row["type"] == issued[key] and row["manage"] is False and
                    row["readOnly"] is False and row["hidePasswords"] is False and row["hasEnabledAccessRule"] is False):
                return False
        return True
    return owner_team(account, org_id) is not None and all(
        account["collections"].get(i, {}).get("organizationId") == org_id for i in ids
    )


def encrypted_fields(value):
    """Allow only encrypted strings and known non-secret SDK metadata in cipher submodels."""
    if isinstance(value, list):
        for entry in value:
            encrypted_fields(entry)
        return
    require(isinstance(value, dict))
    for key, part in value.items():
        if part is None:
            continue
        if key in ("type", "match", "linkedId"):
            require(type(part) is int)
        elif key in ("autofillOnPageLoad", "httpAuthenticationEnabled"):
            require(type(part) is bool)
        elif key in ("lastUsedDate", "passwordRevisionDate"):
            date(part)
        elif key == "fido2Credentials":
            require(part == [])
        elif key == "uris":
            require(isinstance(part, list))
            encrypted_fields(part)
        else:
            sealed(part)


def cipher(body, old, now, org_id, collection_ids):
    row = {
        "object": "cipher", "creationDate": old.get("creationDate", now),
        "edit": True, "viewPassword": True, "organizationUseTotp": False,
        "permissions": {"delete": True, "restore": True}, "collectionIds": collection_ids,
        "favorite": body.get("favorite", False), "reprompt": body.get("reprompt", 0),
        "key": sealed(body["key"]),
    }
    require(type(row["favorite"]) is bool and type(row["reprompt"]) is int and row["reprompt"] in (0, 1))
    require(not body.get("attachments") and not body.get("attachments2"))
    if org_id is not None:
        require(body.get("archivedDate") is None)
        row["organizationId"] = org_id
    if body.get("folderId"):
        row["folderId"] = str(uuid.UUID(body["folderId"]))
    if body.get("archivedDate"):
        row["archivedDate"] = date(body["archivedDate"])
    if old.get("deletedDate"):
        row["deletedDate"] = old["deletedDate"]
    require(type(body["type"]) is int and body["type"] in range(1, len(KINDS) + 1))
    row["type"] = body["type"]
    if body.get("data") is not None:
        require(not any(body.get(key) for key in (*KINDS, "fields", "passwordHistory", "name", "notes")))
        row["data"] = sealed_blob(body["data"])
    else:
        row["name"] = sealed(body["name"])
        if body.get("notes") is not None:
            row["notes"] = sealed(body["notes"])
        detail = KINDS[row["type"] - 1]
        require(isinstance(body.get(detail), dict))
        for key in (detail, "fields", "passwordHistory"):
            if body.get(key) is not None:
                encrypted_fields(body[key])
                row[key] = body[key]
    return row


def write_error(account, body, old):
    if "encryptedFor" in body and body["encryptedFor"] != account["profile"]["id"]:
        return 403
    if old and "lastKnownRevisionDate" in body:
        known = datetime.fromisoformat(date(body["lastKnownRevisionDate"]))
        if known != datetime.fromisoformat(old["revisionDate"]):
            return 409
    return None


def write_cipher(account, body, item_id, action):
    rows = account["ciphers"]
    old = rows.get(item_id, {})
    org_id = old.get("organizationId")
    ids = old.get("collectionIds", [])
    grant = account.get("managed")
    if grant and not item_id and action != "create":
        # Existing personal items remain editable, including explicit share.
        return 403, {}
    if action in ("create", "share"):
        require(set(body) == {"cipher", "collectionIds"} and isinstance(body["cipher"], dict))
        if action == "share" and (org_id or old.get("deletedDate") or old.get("archivedDate")):
            return 409, {}
        ids = body["collectionIds"]
        body = body["cipher"]
        org_id = body["organizationId"]
        require(org_id is not None)
    elif action == "shared-folders_v2":
        require(set(body) == {"sharedFolderIds"})
        if not org_id or old.get("deletedDate"):
            return 409, {}
        ids = body["sharedFolderIds"]
    elif body.get("organizationId", org_id) != org_id:
        # Only the explicit share endpoint can change ownership.
        return 403, {}

    if org_id is not None and not assigned_collections(account, org_id, ids):
        return 403, {}
    if (action == "shared-folders_v2" and grant and org_id == grant.organization and
            grant.my_items not in old["collectionIds"] and grant.my_items in ids):
        return 403, {}
    error = write_error(account, body, old)
    if error:
        return error, {}
    now = timestamp(old.get("revisionDate"))
    if action == "shared-folders_v2":
        row = {**old, "collectionIds": ids, "revisionDate": now}
        rows[item_id] = row
        return 200, {"cipher": row}
    if action in ("delete", "restore"):
        row = {**old, "revisionDate": now}
        if action == "delete":
            row["deletedDate"] = now
        else:
            row.pop("deletedDate", None)
    else:
        require("sharedFolderIds" not in body and "collectionIds" not in body)
        row = cipher(body, old, now, org_id, ids)
        require("folderId" not in row or row["folderId"] in account["folders"])
        row.update(id=item_id or str(uuid.uuid4()), revisionDate=now)
    rows[row["id"]] = row
    return 200, row


def snapshot(account):
    result = {"object": "sync", "profile": account["profile"],
              **{name: list(account[name].values()) for name in ("sends", "ciphers", "folders", "collections")}}
    grant = account.get("managed")
    if grant:
        result["policies"] = [{
            "id": grant.policy_id, "organizationId": grant.organization, "type": 5, "enabled": True,
            "data": {"enableIndividualItemsTransfer": False}, "revisionDate": grant.revision,
        }]
    return result


def relationships(pairs, count, destinations):
    # ImportCiphersRequest and ImportOrganizationCiphersRequest use zero-based
    # KvpRequest indexes. Python would otherwise allow booleans and negative indexes.
    require(isinstance(pairs, list) and len(pairs) <= count)
    mapping = {}
    for pair in pairs:
        require(isinstance(pair, dict) and set(pair) == {"key", "value"})
        key, value = pair["key"], pair["value"]
        require(type(key) is int and 0 <= key < count and key not in mapping)
        require(type(value) is int and 0 <= value < len(destinations))
        mapping[key] = destinations[value]
    return mapping


def encrypted_payload(row):
    # Ignore destination indexes and server metadata when rejecting a replay.
    # Independently encrypted items may have identical plaintext names.
    return json.dumps({key: row[key] for key in ("key", "data", "name", "notes", "fields",
                       "passwordHistory", *KINDS) if key in row}, sort_keys=True, separators=(",", ":"))


def import_date(value):
    # Match the sync reader's timestamp format before accepting a new record.
    require(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)",
                         date(value), re.ASCII))


def import_details(kind, details):
    # cipher() validates encrypted strings and metadata types after this check.
    require(isinstance(details, dict) and set(details) <= IMPORT_DETAILS[kind])
    if kind == "secureNote":
        require(details.get("type") == 0)
    elif kind == "sshKey":
        require(details.get("privateKey") is not None)
    elif kind == "login":
        if details.get("passwordRevisionDate") is not None:
            import_date(details["passwordRevisionDate"])
        uris = details.get("uris")
        require(uris is None or isinstance(uris, list))
        for entry in uris or []:
            require(isinstance(entry, dict) and set(entry) <= {"uri", "uriChecksum", "match"})
            require(entry.get("uri") is not None)
            match = entry.get("match")
            require(match is None or (type(match) is int and match in range(6)))
        if details.get("uri") is not None:
            require(uris and details["uri"] == uris[0]["uri"])


def import_item(item, org_id, collections):
    # Reject fields which a single-item edit could ignore, especially direct
    # identifiers and unsupported attachments. Associations come from indexes.
    require(set(item) <= IMPORT_FIELDS)
    require(type(item["type"]) is int and 1 <= item["type"] <= len(IMPORT_DETAILS))
    detail = KINDS[item["type"] - 1]
    require(all(item.get(kind) is None for kind in IMPORT_DETAILS if kind != detail))
    if "encryptedByKeyId" in item:
        require(re.fullmatch(r"[0-9a-fA-F]+", opaque(item["encryptedByKeyId"])))
    for field in ("lastKnownRevisionDate", "archivedDate"):
        if item.get(field) is not None:
            import_date(item[field])
    for field in ("attachments", "attachments2"):
        require(item.get(field) in (None, {}, []))
    for field in ("fields", "passwordHistory"):
        if item.get(field) is not None:
            require(isinstance(item[field], list) and all(isinstance(v, dict) for v in item[field]))
    for field in item.get("fields") or []:
        require(set(field) <= {"name", "type", "value", "linkedId"})
        require(type(field["type"]) is int and field["type"] in range(4))
        link = field.get("linkedId")
        if field["type"] == 3:
            require(type(link) is int and link in IMPORT_LINKS.get(detail, ()))
        else:
            require(link is None)
    for history in item.get("passwordHistory") or []:
        require(set(history) == {"password", "lastUsedDate"})
        require(history["password"] is not None)
        import_date(history["lastUsedDate"])
    if item.get("data") is not None:
        require(item.get(detail) is None and item.get("name") is None and item.get("notes") is None)
    else:
        import_details(detail, item[detail])
    now = timestamp()
    row = cipher(item, {}, now, org_id, collections)
    row.update(id=str(uuid.uuid4()), revisionDate=now)
    return row


def import_ciphers(account, body, org_id=None):
    expected = {"ciphers", "folders", "folderRelationships"}
    grant = account.get("managed")
    managed = grant and grant.organization == org_id
    if grant and org_id is None:
        return 403, {}
    # The importer requires an accessible, manageable collection somewhere
    # else in the vault before offering My items as a destination.
    if managed and not any(
        row["manage"] is True and row["readOnly"] is False and row["hidePasswords"] is False and
        row["hasEnabledAccessRule"] is False and row["type"] == 0 and owner_team(account, row["organizationId"])
        for row in account["collections"].values()
    ):
        return 403, {}
    if org_id is not None:
        expected.update(("collections", "collectionRelationships"))
        if not managed and not owner_team(account, org_id):
            return 403, {}
    require(set(body) == expected)
    items, folders = body["ciphers"], body["folders"]
    require(isinstance(items, list) and 1 <= len(items) <= 1000)
    require(isinstance(folders, list) and len(folders) <= 1000)
    # Stage both tables privately. No existing record is modified, including
    # existing folders whose names the importer may have encrypted afresh.
    staged = {**account, "folders": account["folders"].copy(), "ciphers": account["ciphers"].copy()}
    folder_ids = []
    names = {row["name"] for row in account["folders"].values()}
    for folder in folders:
        require(isinstance(folder, dict) and set(folder) in ({"name"}, {"id", "name"}))
        name = sealed(folder["name"])
        if "id" in folder:
            folder_id = folder["id"]
            if folder_id not in account["folders"]:
                return 403, {}
        else:
            require(name not in names)
            names.add(name)
            folder_id = str(uuid.uuid4())
            require(folder_id not in staged["folders"])
            staged["folders"][folder_id] = {"object": "folder", "id": folder_id, "name": name,
                                            "revisionDate": timestamp()}
        folder_ids.append(folder_id)
    require(len(set(folder_ids)) == len(folder_ids))
    personal = relationships(body["folderRelationships"], len(items), folder_ids)
    shared = {}
    if org_id is not None:
        collections = body["collections"]
        require(isinstance(collections, list) and len(collections) == 1)
        collection = collections[0]
        require(isinstance(collection, dict) and set(collection) <= {"id", "name", "groups", "users"})
        require(collection.get("groups", []) == [] and collection.get("users", []) == [])
        sealed(collection["name"])
        target = account["collections"].get(collection["id"])
        if managed:
            if not (target and collection["id"] == grant.my_items and target["name"] == collection["name"]
                    and assigned_collections(account, org_id, [grant.my_items])):
                return 403, {}
        elif not (target and target["organizationId"] == org_id and target["manage"] is True
                  and target["readOnly"] is False and target["hidePasswords"] is False
                  and target["hasEnabledAccessRule"] is False):
            return 403, {}
        shared = relationships(body["collectionRelationships"], len(items), [target["id"]])
        require(len(shared) == len(items))

    seen = {encrypted_payload(row) for row in account["ciphers"].values()}
    for index, item in enumerate(items):
        require(isinstance(item, dict) and "encryptedFor" in item)
        if item.get("organizationId") != org_id or write_error(account, item, {}):
            return 403, {}
        row = import_item(item, org_id, [shared[index]] if org_id is not None else [])
        payload = encrypted_payload(row)
        require(payload not in seen)
        seen.add(payload)
        if index in personal:
            row["folderId"] = personal[index]
        require(row["id"] not in staged["ciphers"])
        staged["ciphers"][row["id"]] = row

    # The app reads a complete snapshot after a write. Do not commit a batch
    # that would push that reply over the transport's 8 MiB limit.
    if len(json.dumps(snapshot(staged), separators=(",", ":"))) > LIMIT:
        return 413, {}
    account.update(folders=staged["folders"], ciphers=staged["ciphers"])
    return 200, {}


def text_send(body, old):
    # Text Sends only. No recipients, external delivery, public links or file uploads.
    require(body["type"] == 0 and not body.get("file") and not body.get("data"))
    require(body.get("authType") in (None, 2) and not body.get("emails") and not body.get("password"))
    text = body["text"]
    row = {
        "object": "send", "type": 0, "authType": 2, "accessCount": old.get("accessCount", 0),
        "accessId": old.get("accessId") or secrets.token_urlsafe(16),
        "key": sealed(body["key"]), "name": sealed(body["name"]),
        "text": {"text": sealed(text["text"]), "hidden": text.get("hidden", False)},
        "disabled": body["disabled"], "hideEmail": body.get("hideEmail", False),
        "deletionDate": date(body["deletionDate"]),
    }
    require(all(type(flag) is bool for flag in (row["disabled"], row["hideEmail"], row["text"]["hidden"])))
    if body.get("notes") is not None:
        row["notes"] = sealed(body["notes"])
    if body.get("expirationDate"):
        row["expirationDate"] = date(body["expirationDate"])
    if body.get("maxAccessCount") is not None:
        require(type(body["maxAccessCount"]) is int and body["maxAccessCount"] > 0)
        row["maxAccessCount"] = body["maxAccessCount"]
    return row


class DeviceChallenge(NamedTuple):
    # The same account/device/deadline prefix as the Authenticator-only mode.
    account_id: str
    device: str
    deadline: float
    device_type: str | None
    device_name: str | None
    resent: bool = False
    awaiting_authenticator: bool = False


class Fixture(HTTPServer):
    account = None
    disable_user_registration = False
    authenticator = False
    new_device = False
    _challenge = None
    _verification = None
    registration_log = None
    # One in-process receipt. No mail transport, address, message or HTTP reader.
    _hint_delivered = False

    def registration_event(self, event):
        # Optional X11 receipt. Neither the request nor the response is logged.
        if self.registration_log is None:
            return
        if event not in ("issued", "accepted", "expired", "rejected", "prelogin", "device"):
            raise ValueError("Unknown fixture stage")
        print(event, file=self.registration_log, flush=True)
        if event in ("expired", "rejected", "device"):
            self.registration_log = None

    def take_hint_delivery(self):
        delivered = self._hint_delivered
        self._hint_delivered = False
        return delivered

    def service_actions(self):
        expire_grants(self.account)
        if self._challenge and time.monotonic() >= self._challenge[2]:
            self._challenge = None
        # Drop expired material even while serve_forever is idle. The finish
        # path also checks the deadline at acceptance, independent of polling.
        pending = self._verification
        if pending and time.monotonic() >= pending[2]:
            self._verification = None
            self.registration_event("expired")

    def resend_device_code(self, body, device):
        self.service_actions()
        pending = self._challenge
        account = self.account
        require(self.new_device and isinstance(pending, DeviceChallenge)
                and pending.device == device and not pending.resent and not pending.awaiting_authenticator
                and account and pending.account_id == account["profile"]["id"])
        require(set(body) == {"email", "masterPasswordHash"} and body["email"] == account["profile"]["email"])
        verifier = body["masterPasswordHash"]
        require(isinstance(verifier, str) and verifier.isascii()
                and secrets.compare_digest(verifier, account["verifier"]))
        # Rotate the synthetic answer once. No delivery or deadline extension.
        self._challenge = pending._replace(resent=True)
        return 200, {}

    def desktop_login(self, form, headers):
        # Spend any pending attempt before checking credentials, device or code.
        pending, self._challenge = self._challenge, None
        account = self.account
        device = form.get("deviceIdentifier", "")
        allowed = LOGIN_FIELDS | AUTHENTICATOR_FIELDS
        if self.new_device:
            allowed.add("newDeviceOtp")
        if (not valid_login(account, form) or "username" not in form
                or "Authorization" in headers or "Cookie" in headers or "Transfer-Encoding" in headers
                or len(headers.get_all("Content-Length", [])) != 1
                or len(headers.get_all("Content-Type", [])) != 1
                or headers.get_content_type() != "application/x-www-form-urlencoded"
                or not set(form) <= allowed
                or not DEVICE_UUID.fullmatch(device)):
            return 400, INVALID_LOGIN
        binding = account["profile"]["id"], device
        has_factor = not AUTHENTICATOR_FIELDS.isdisjoint(form)
        if self.new_device:
            if form["username"] != account["profile"]["email"]:
                return 400, INVALID_LOGIN
            metadata = form.get("deviceType"), form.get("deviceName")
            if "newDeviceOtp" not in form:
                # A duplicate first grant must not reset a rotated code or
                # extend the deadline for the same pending login.
                if has_factor or (pending and pending[:2] == binding and time.monotonic() < pending[2]):
                    return 400, INVALID_LOGIN
                self._challenge = DeviceChallenge(*binding, time.monotonic() + CHALLENGE_SECONDS, *metadata)
                self.registration_event("device")
                return 400, {
                    "error": "invalid_grant", "ErrorModel": {"Message": "new device verification required"},
                    "DeviceVerified": False,
                }
            if (not isinstance(pending, DeviceChallenge) or pending[:2] != binding
                    or metadata != (pending.device_type, pending.device_name)
                    or time.monotonic() >= pending.deadline or pending.awaiting_authenticator != has_factor):
                return 400, INVALID_LOGIN
            # Only these exact six ASCII digits are accepted at either step.
            if form["newDeviceOtp"] != ("147258" if pending.resent else "369258"):
                return 400, {"error": "invalid_grant", "error_description": "Invalid New Device OTP"}
            if not self.authenticator:
                return issue_session(account, device)

        if not has_factor:
            deadline = time.monotonic() + CHALLENGE_SECONDS
            self._challenge = (pending._replace(awaiting_authenticator=True, deadline=deadline)
                               if self.new_device else (*binding, deadline))
            return 400, {
                "error": "invalid_grant", "error_description": "Two factor required.",
                "TwoFactorProviders": ["0"], "TwoFactorProviders2": {"0": None},
            }
        # Fixed synthetic Authenticator response. No enrollment, TOTP seed or trusted device.
        if (not pending or pending[:2] != binding or time.monotonic() >= pending[2]
                or form.get("twoFactorProvider") != "0" or form.get("twoFactorRemember") != "0"
                or form.get("twoFactorToken") != "246810"):
            return 400, INVALID_LOGIN
        return issue_session(account, device)

    def registration_denial(self):
        if self.account is not None:
            return 409
        return 403 if self.disable_user_registration else None

    def start_registration(self, body):
        require(set(body) == {"email", "name", "receiveMarketingEmails"})
        require(TEST_EMAIL.fullmatch(body["email"]) and body["name"] is None
                and body["receiveMarketingEmails"] is False)
        denial = self.registration_denial()
        if denial is not None:
            self._verification = None
            return denial, {}
        # A loopback-only fixture. Return the opaque value directly instead of
        # sending email. A second request replaces the single pending signup.
        value = secrets.token_urlsafe(32)
        self._verification = body["email"], value, time.monotonic() + VERIFICATION_SECONDS
        self.registration_event("issued")
        return 200, value

    def finish_registration(self, body):
        denial = self.registration_denial()
        if denial is not None:
            self._verification = None
            return denial, {}
        value = body["emailVerificationToken"]
        require(isinstance(value, str) and value.isascii())
        candidate = registration(body)
        # The fixture preserves opaque SDK metadata. A copied verification
        # token must not survive there or appear in future login/sync replies.
        require(len(value) == 43 and value not in json.dumps(candidate))
        self.service_actions()
        pending = self._verification
        require(pending and pending[0] == candidate["profile"]["email"]
                and secrets.compare_digest(pending[1], value))
        self._verification = None
        self.account = candidate
        self.registration_event("accepted")
        return 200, {}

    def handle_error(self, request, client_address):
        pass  # Never print requests, payloads or exception details.


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def log_message(self, *args):
        pass

    def send_error(self, code, *args, **kwargs):
        self.reply(code, {})

    def reply(self, status, payload):
        raw = b"" if status == 204 else json.dumps(payload, separators=(",", ":")).encode()
        self.close_connection = True
        self.send_response_only(status)
        if status != 204:
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(raw)

    def body(self, form=False):
        require(not self.headers.get("Transfer-Encoding"))
        size = int(self.headers["Content-Length"])
        require(0 < size <= LIMIT)
        raw = self.rfile.read(size)
        require(len(raw) == size)
        if form:
            values = parse_qs(raw.decode(), strict_parsing=True, keep_blank_values=True, max_num_fields=64)
            require(all(len(parts) == 1 for parts in values.values()))
            return {name: parts[0] for name, parts in values.items()}
        body = json.loads(raw.decode(), object_pairs_hook=unique_fields)
        require(isinstance(body, dict))
        return body

    def change_body(self):
        body = self.body()
        require("ONLY_SYNTHETIC_" not in json.dumps(body))
        return body

    def route(self):
        method, path = self.command, self.path
        account = self.server.account
        if method == "GET" and path == "/api/config":
            require("Authorization" not in self.headers and "Cookie" not in self.headers)
            return 200, {"settings": {
                "disableUserRegistration": self.server.registration_denial() is not None,
                "enableEmailVerification": False,
            }}
        if method == "POST" and path in ("/identity/accounts/register/send-verification-email",
                                         "/identity/accounts/register/finish"):
            body = self.body()
            require("Authorization" not in self.headers and "Cookie" not in self.headers)
            if path.endswith("/send-verification-email"):
                require(len(self.headers.get_all("Content-Type", [])) == 1
                        and self.headers.get_content_type() == "application/json")
                return self.server.start_registration(body)
            return self.server.finish_registration(body)
        if method == "POST" and path == "/identity/accounts/prelogin/password":
            if not account or self.body()["email"].strip().lower() != account["profile"]["email"]:
                return 400, {}
            self.server.registration_event("prelogin")
            return 200, {"kdfSettings": KDF, "salt": account["unlock"]["Salt"]}
        if method == "POST" and path == "/identity/connect/token":
            try:
                form = self.body(form=True)
            except (ValueError, TypeError, KeyError, OverflowError):
                self.server._challenge = None
                raise
            if form.get("grant_type") == "send_access":
                return issue(account, form, self.headers)
            if self.server.new_device or self.server.authenticator:
                return self.server.desktop_login(form, self.headers)
            return token(account, form)
        if self.server.new_device and method == "POST" and path == "/api/accounts/resend-new-device-otp":
            # Each fixture sign-in uses a fresh device ID. A cancelled HTTP request
            # must not rotate a later login's code for the same synthetic account.
            require("Authorization" not in self.headers and "Cookie" not in self.headers
                    and "Transfer-Encoding" not in self.headers
                    and len(self.headers.get_all("X-Test-Device", [])) == 1
                    and len(self.headers.get_all("Content-Length", [])) == 1
                    and len(self.headers.get_all("Content-Type", [])) == 1
                    and self.headers.get_content_type() == "application/json")
            return self.server.resend_device_code(self.body(), self.headers["X-Test-Device"])
        if method == "POST" and path == "/api/sends/access":
            return redeem(account, self.headers)
        if method == "POST" and path == "/api/accounts/password-hint":
            body = self.body()
            require("Authorization" not in self.headers and "Cookie" not in self.headers)
            require(set(body) == {"email"} and TEST_EMAIL.fullmatch(body["email"]))
            if account and account["has_hint"] and account["profile"]["email"] == body["email"]:
                self.server._hint_delivered = True
            return 200, {}

        authorization = self.headers.get("Authorization", "")
        if not (account and account["token"] and time.monotonic() < account["expires_at"] and authorization.isascii()
                and len(self.headers.get_all("Authorization", [])) == 1
                and secrets.compare_digest(authorization, "Bearer " + account["token"])):
            return 401, {}
        if path == "/api/devices" or path.startswith("/api/devices/"):
            return self.device_route(account)
        if method == "GET" and path == "/api/accounts/profile":
            return 200, account["profile"]
        if method == "GET" and path == "/api/accounts/revision-date":
            require("Transfer-Encoding" not in self.headers and self.headers.get_all("Content-Length", []) in ([], ["0"]))
            return 200, account["revision_ms"]
        if method == "GET" and path == "/api/sync?excludeDomains=true":
            return 200, snapshot(account)
        status, payload = self.vault_route(account)
        # The fixture handles one request at a time. Advance once per committed
        # mutation, even for a batch or a delete with no remaining item timestamp.
        if method in ("POST", "PUT", "DELETE") and status == 200:
            account["revision_ms"] = max(account["revision_ms"] + 1, time.time_ns() // 1_000_000)
        return status, payload

    def device_route(self, account):
        require("Transfer-Encoding" not in self.headers and self.headers.get_all("Content-Length", []) in ([], ["0"]))
        devices = account["devices"]
        current = account["current_device"]
        if self.command == "GET":
            if self.path == "/api/devices":
                return 200, {"object": "list", "data": list(reversed(devices.values())), "continuationToken": None}
            lookup = DEVICE_LOOKUP.fullmatch(self.path)
            if lookup and lookup[1] == current and current in devices:
                return 200, devices[current]
        if self.command == "POST":
            match = DEVICE_DEACTIVATE.fullmatch(self.path)
            if match:
                for identifier, row in devices.items():
                    if row["id"] == match[1]:
                        if current not in devices or identifier == current:
                            return 403, {}
                        del devices[identifier]
                        return 204, None
        return 404, {}

    def vault_route(self, account):
        method, path = self.command, self.path
        if method == "POST" and path == "/api/ciphers/import":
            return import_ciphers(account, self.change_body())
        organization_import = ORG_IMPORT.fullmatch(path)
        if method == "POST" and organization_import:
            return import_ciphers(account, self.change_body(), organization_import[1])
        if method == "POST" and path == "/api/fixture/organizations":
            return create_team(account, self.change_body())
        collection = COLLECTION.fullmatch(path)
        if collection:
            body = self.change_body() if method in ("POST", "PUT") else None
            org_id, collection_id = collection.groups()
            return write_collection(account, method, org_id, collection_id, body)
        if method == "POST" and path == "/api/ciphers/create":
            return write_cipher(account, self.change_body(), None, "create")

        resource = RESOURCE.fullmatch(path)
        if not resource:
            return 404, {}
        kind, item_id, action = resource.groups()
        if action and (method != "PUT" or kind != "ciphers"):
            return 404, {}
        rows = account[kind]
        if item_id and item_id not in rows:
            return 404, {}
        if item_id and kind == "ciphers" and rows[item_id].get("organizationId"):
            item = rows[item_id]
            if not assigned_collections(account, item["organizationId"], item["collectionIds"]):
                return 403, {}
        if method == "GET" and item_id and kind in ("ciphers", "sends"):
            return 200, rows[item_id]
        if method == "DELETE" and item_id:
            if kind == "folders":
                for item in account["ciphers"].values():
                    if item.get("folderId") == item_id:
                        del item["folderId"]
                        item["revisionDate"] = timestamp(item["revisionDate"])
            del rows[item_id]
            return 200, {}
        if not ((method == "PUT" and item_id) or (method == "POST" and not item_id)):
            return 405, {}
        # The generated SDK delete/restore calls send no payload.
        empty = action in ("delete", "restore") and self.headers.get("Content-Length", "0") == "0"
        body = {} if empty else self.change_body()
        if kind == "ciphers":
            return write_cipher(account, body, item_id, action)
        old = rows.get(item_id, {})
        error = write_error(account, body, old)
        if error:
            return error, {}
        now = timestamp(old.get("revisionDate"))
        if kind == "sends":
            row = text_send(body, old)
        else:
            row = {"object": "folder", "name": sealed(body["name"])}
        row.update(id=item_id or str(uuid.uuid4()), revisionDate=now)
        rows[row["id"]] = row
        return 200, row

    def dispatch(self):
        try:
            status, payload = self.route()
        except (ValueError, TypeError, KeyError, AttributeError, OverflowError, RecursionError):
            status, payload = 400, {}
        if status >= 400 and self.command == "POST" and self.path in (
            "/identity/accounts/register/send-verification-email", "/identity/accounts/register/finish",
            "/identity/accounts/prelogin/password", "/identity/connect/token",
        ):
            # The expected device challenge uses HTTP 400. Its dedicated
            # event already ended the trace before the reply reached here.
            self.server.registration_event("rejected")
        self.reply(status, payload)

    do_GET = do_POST = do_PUT = do_DELETE = dispatch


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--authenticator", action="store_true")
    parser.add_argument("--new-device", action="store_true")
    parser.add_argument("--registration-log", type=argparse.FileType("w", encoding="ascii"))
    args = parser.parse_args()
    with Fixture(("127.0.0.1", 0), Handler) as server:
        server.authenticator = args.authenticator
        server.new_device = args.new_device
        server.registration_log = args.registration_log
        print(server.server_port, flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
