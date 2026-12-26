"""Recipient grants for the single-threaded loopback fixture. No outbound I/O."""

import re
import secrets
import time
from datetime import UTC, datetime


GRANT_SECONDS = 300
FORM = {"grant_type": "send_access", "client_id": "send", "scope": "api.send.access"}


def expire_grants(account):
    if not account:
        return
    grants = account.get("_send_grants", {})
    now = time.monotonic()
    for send_id, (_, _, _, deadline) in list(grants.items()):
        if now >= deadline or send_id not in account["sends"]:
            del grants[send_id]


def _available(row):
    if (not row or type(row.get("type")) is not int or row["type"] != 0
            or type(row.get("authType")) is not int or row["authType"] != 2
            or row.get("disabled") is not False):
        return False
    if any(row.get(field) is not None for field in ("password", "emails", "file", "data")):
        return False
    now = datetime.now(UTC)
    if datetime.fromisoformat(row["deletionDate"]) <= now:
        return False
    if row.get("expirationDate") and datetime.fromisoformat(row["expirationDate"]) <= now:
        return False
    return row.get("maxAccessCount") is None or row["accessCount"] < row["maxAccessCount"]


def issue(account, form, headers):
    """Handle only the anonymous send_access grant at /identity/connect/token."""
    if ("Authorization" in headers or "Cookie" in headers or "Transfer-Encoding" in headers
            or len(headers.get_all("Content-Type", [])) != 1
            or headers.get_content_type() != "application/x-www-form-urlencoded"
            or set(form) != {*FORM, "send_id"} or any(form[k] != v for k, v in FORM.items())):
        return 400, {"error": "invalid_request"}
    access_id = form["send_id"]
    if not isinstance(access_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{22}", access_id):
        return 400, {"error": "invalid_grant", "send_access_error_type": "send_id_invalid"}
    rows = account["sends"].values() if account else ()
    matches = [row for row in rows if row["accessId"] == access_id]
    if len(matches) != 1 or not _available(matches[0]):
        return 400, {"error": "invalid_grant", "send_access_error_type": "send_id_invalid"}
    row = matches[0]
    # One pending grant per Send, distinct from the account's bearer namespace.
    token = "send." + secrets.token_urlsafe(32)
    account.setdefault("_send_grants", {})[row["id"]] = (
        token, access_id, row["revisionDate"], time.monotonic() + GRANT_SECONDS,
    )
    return 200, {"access_token": token, "token_type": "Bearer", "expires_in": GRANT_SECONDS,
                 "scope": FORM["scope"]}


def redeem(account, headers):
    """Consume one Send bearer at /api/sends/access. Never read an owner token."""
    if ("Cookie" in headers or "Transfer-Encoding" in headers
            or headers.get_all("Content-Length", []) not in ([], ["0"])):
        return 400, {}
    auth = headers.get_all("Authorization", [])
    if not account or len(auth) != 1 or not re.fullmatch(r"Bearer send\.[A-Za-z0-9_-]{43}", auth[0]):
        return 401, {}
    expire_grants(account)
    grants = account.get("_send_grants", {})
    send_id = next((i for i, grant in grants.items() if secrets.compare_digest(grant[0], auth[0][7:])), None)
    if send_id is None:
        return 401, {}
    _, access_id, revision, deadline = grants.pop(send_id)
    if time.monotonic() >= deadline:
        return 401, {}
    row = account["sends"].get(send_id)
    if (not _available(row) or row["id"] != send_id or row["accessId"] != access_id
            or row["revisionDate"] != revision):
        return 404, {}
    # Project the recipient fields explicitly. Neither the link key nor the
    # owner's wrapped key, private notes, or account identity belong here.
    response = {
        "id": access_id, "type": 0, "name": row["name"],
        "text": {"text": row["text"]["text"], "hidden": row["text"]["hidden"]},
        "expirationDate": row.get("expirationDate"),
    }
    row["accessCount"] += 1
    account["revision_ms"] = max(account["revision_ms"] + 1, time.time_ns() // 1_000_000)
    return 200, response
