"""In-memory HTTP fixture for one synthetic SDK account. Never run by the app.

This checks request shapes and opaque envelopes only. It is not an identity
provider, a cryptographic verifier or an implementation of the Bitwarden server.
"""

import base64
import json
import re
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs


LIMIT = 8 * 1024 * 1024
KDF = {"kdfType": 0, "iterations": 600000}
KINDS = ("login", "secureNote", "card", "identity", "sshKey", "bankAccount",
         "driversLicense", "passport")
RESOURCE = re.compile(r"/api/(sends|ciphers|folders)(?:/([a-f0-9-]{36})(?:/(delete|restore))?)?")


def require(condition):
    if not condition:
        raise ValueError()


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
    blob = json.loads(opaque(value))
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
    email = body["email"].strip().lower()
    require(re.fullmatch(r"[a-z0-9_.+-]{1,64}@example\.invalid", email))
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
        "verifier": verifier, "keys": keys, "unlock": option, "token": None,
        "sends": {}, "ciphers": {}, "folders": {},
    }


def token(account, form):
    user = form.get("username", form.get("email", "")).strip().lower()
    password = form.get("password", "")
    if not (account and form.get("grant_type") == "password" and form.get("client_id") == "desktop"
            and user == account["profile"]["email"] and password.isascii()
            and secrets.compare_digest(password, account["verifier"])):
        return 400, {"error": "invalid_grant", "error_description": "Invalid fixture credentials"}
    # One opaque session per login. A new login invalidates the previous session.
    account["token"] = secrets.token_urlsafe(32)
    return 200, {
        "access_token": account["token"], "token_type": "Bearer",
        "expires_in": 3600, "scope": "api offline_access",
        "AccountKeys": account["keys"], "Kdf": KDF["kdfType"], "KdfIterations": KDF["iterations"],
        "UserDecryptionOptions": {"HasMasterPassword": True, "MasterPasswordUnlock": account["unlock"]},
    }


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


def cipher(body, old, now):
    row = {
        "object": "cipher", "creationDate": old.get("creationDate", now),
        "edit": True, "viewPassword": True, "organizationUseTotp": False,
        "permissions": {"delete": True, "restore": True}, "collectionIds": [],
        "favorite": body.get("favorite", False), "reprompt": body.get("reprompt", 0),
        "key": sealed(body["key"]),
    }
    require(type(row["favorite"]) is bool and type(row["reprompt"]) is int and row["reprompt"] in (0, 1))
    require(not body.get("organizationId") and not body.get("attachments") and not body.get("attachments2"))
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


def text_send(body, old):
    # Text Sends only. No recipients, external delivery, public links or file uploads.
    require(body["type"] == 0 and not body.get("file") and not body.get("data"))
    require(body.get("authType") in (None, 2) and not body.get("emails") and not body.get("password"))
    text = body["text"]
    row = {
        "object": "send", "type": 0, "authType": 2, "accessCount": 0,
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


class Fixture(HTTPServer):
    account = None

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
        raw = json.dumps(payload, separators=(",", ":")).encode()
        self.close_connection = True
        self.send_response_only(status)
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
        body = json.loads(raw.decode())
        require(isinstance(body, dict))
        return body

    def route(self):
        method, path = self.command, self.path
        account = self.server.account
        if method == "POST" and path == "/identity/accounts/register/finish":
            if account:
                return 409, {}
            self.server.account = registration(self.body())
            return 200, {}
        if method == "POST" and path == "/identity/accounts/prelogin/password":
            if not account or self.body()["email"].strip().lower() != account["profile"]["email"]:
                return 400, {}
            return 200, {"kdfSettings": KDF, "salt": account["unlock"]["Salt"]}
        if method == "POST" and path == "/identity/connect/token":
            return token(account, self.body(form=True))

        authorization = self.headers.get("Authorization", "")
        if not (account and account["token"] and authorization.isascii()
                and secrets.compare_digest(authorization, "Bearer " + account["token"])):
            return 401, {}
        if method == "GET" and path == "/api/accounts/profile":
            return 200, account["profile"]
        if method == "GET" and path == "/api/sync?excludeDomains=true":
            return 200, {"object": "sync", "profile": account["profile"],
                         **{name: list(account[name].values()) for name in ("sends", "ciphers", "folders")}}

        resource = RESOURCE.fullmatch(path)
        if not resource:
            return 404, {}
        kind, item_id, action = resource.groups()
        if action and (method != "PUT" or kind != "ciphers"):
            return 404, {}
        rows = account[kind]
        if item_id and item_id not in rows:
            return 404, {}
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
        body = {} if action and self.headers.get("Content-Length", "0") == "0" else self.body()
        require("ONLY_SYNTHETIC_" not in json.dumps(body))
        old = rows.get(item_id, {})
        if "encryptedFor" in body and body["encryptedFor"] != account["profile"]["id"]:
            return 403, {}
        if item_id and "lastKnownRevisionDate" in body:
            if datetime.fromisoformat(date(body["lastKnownRevisionDate"])) != datetime.fromisoformat(old["revisionDate"]):
                return 409, {}
        now = timestamp(old.get("revisionDate"))
        if action:
            if action == "delete":
                old["deletedDate"] = now
            else:
                old.pop("deletedDate", None)
            old["revisionDate"] = now
            return 200, old
        if kind == "sends":
            row = text_send(body, old)
        elif kind == "ciphers":
            row = cipher(body, old, now)
            require("folderId" not in row or row["folderId"] in account["folders"])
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
        self.reply(status, payload)

    do_GET = do_POST = do_PUT = do_DELETE = dispatch


if __name__ == "__main__":
    with Fixture(("127.0.0.1", 0), Handler) as server:
        print(server.server_port, flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
