"""Run an explicit Node or ELF probe against a temporary loopback-only fixture."""

import os
from pathlib import Path
from runpy import run_path
import subprocess
import sys
from threading import Thread


helpers = run_path(str(Path(__file__).with_name("bitwarden-hint.test.py")))
fixture = helpers["fixture"]
MARKERS = (
    "Transport entered",
    "Transport UTF-8 checked",
    "Transport Blob checked",
    "Transport random view checked",
    "Transport config checked",
    "Transport environments checked",
    "Transport challenge checked",
    "Transport retry checked",
    "Transport device resend checked",
    "Transport device and authenticator checked",
    "Transport closed",
)
TOKEN = "/identity/connect/token"
RESEND = "/api/accounts/resend-new-device-otp"
FORM = {
    "grant_type": "password", "client_id": "desktop", "scope": "api offline_access",
    "username": helpers["EMAIL"], "password": "fixture", "deviceType": "8",
    "deviceIdentifier": "00000000-0000-4000-8000-000000000001", "deviceName": "Transport fixture",
}
FACTOR = {"twoFactorToken": "246810", "twoFactorProvider": "0", "twoFactorRemember": "0"}
DEVICE_FORM = {**FORM, "password": "A" * 40 + "+/A="}
RESEND_JSON = {"email": FORM["username"], "masterPasswordHash": DEVICE_FORM["password"]}
VERIFIED = {**DEVICE_FORM, "newDeviceOtp": "147258"}
STEPS = [
    ("GET", "/api/config", 200, None),
    ("POST", TOKEN, 400, FORM),
    ("POST", TOKEN, 200, {**FORM, **FACTOR}),
    ("POST", TOKEN, 400, DEVICE_FORM),
    ("POST", RESEND, 200, RESEND_JSON),
    ("POST", TOKEN, 400, VERIFIED),
    ("POST", TOKEN, 200, {**VERIFIED, **FACTOR}),
]
EXPECTED = [step[:3] for step in STEPS]


class ProbeHandler(fixture["Handler"]):
    def body(self, form=False):
        data = super().body(form)
        # The fixture rejects duplicate form fields and duplicate JSON keys.
        # Exact object equality also rejects unexpected fields or encoded values.
        index = len(self.server.seen)
        if (index >= len(STEPS) or self.path != STEPS[index][1]
                or form != (self.path == TOKEN) or data != STEPS[index][3]):
            self.server.failed = True
            raise ValueError()
        return data

    def reply(self, status, payload):
        self.server.seen.append((self.command, self.path, status))
        if len(self.server.seen) == 3:
            # Keep the original Authenticator-only exchange independent. The
            # next login reuses the device identifier with a fresh test account.
            if self.server._challenge is not None or not self.server.account["token"]:
                self.server.failed = True
            account = helpers["registration"]()
            account["masterPasswordAuthentication"]["masterPasswordAuthenticationHash"] = DEVICE_FORM["password"]
            self.server.account = fixture["registration"](account)
            self.server.new_device = True
        elif 1 < len(self.server.seen) < len(STEPS):
            if self.server._challenge is None or self.server.account["token"] is not None:
                self.server.failed = True
        super().reply(status, payload)


class EmptyHandler(fixture["Handler"]):
    def reply(self, status, payload):
        self.server.seen.append((self.command, self.path, status))
        if self.headers.get("Authorization") or self.headers.get("Cookie"):
            self.server.failed = True
        super().reply(status, payload)


class ProbeServer(fixture["Fixture"]):
    authenticator = True
    active = 0
    failed = False

    def process_request(self, request, client_address):
        self.active += 1
        try:
            super().process_request(request, client_address)
        finally:
            self.active -= 1

    def handle_error(self, request, client_address):
        self.failed = True


def report(output):
    # Never relay child output, command arguments, request data or exceptions.
    lines = output.splitlines()
    for line, marker in zip(lines, MARKERS):
        if line != marker.encode():
            return False
        print(marker, flush=True)
    return len(lines) == len(MARKERS)


def run(command):
    if not command:
        return False
    with (ProbeServer(("127.0.0.1", 0), ProbeHandler) as server,
          ProbeServer(("127.0.0.1", 0), EmptyHandler) as alternate):
        server.account = fixture["registration"](helpers["registration"]())
        server.seen = []
        alternate.seen = []
        env = {key: os.environ[key] for key in ("PATH", "SystemRoot", "TEMP", "TMP") if key in os.environ}
        env["NONA_BITWARDEN_TEST_PORT"] = str(server.server_port)
        env["NONA_BITWARDEN_TEST_ALT_PORT"] = str(alternate.server_port)
        threads = [Thread(target=service.serve_forever, args=(0.02,), daemon=True) for service in (server, alternate)]
        for thread in threads:
            thread.start()
        try:
            # A leaked 15-second HTTP deadline must not count as prompt teardown.
            result = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True,
                                    timeout=12, env=env, check=False)
        except subprocess.TimeoutExpired as error:
            report(error.stdout or b"")
            return False
        except OSError:
            return False
        finally:
            server.shutdown()
            alternate.shutdown()
            for thread in threads:
                thread.join()
        valid = (report(result.stdout) and not result.stderr and result.returncode == 0
                 and all(not thread.is_alive() for thread in threads)
                 and all(not service.failed and service.active == 0 for service in (server, alternate))
                 and alternate.seen == [("GET", "/api/config", 200)] and alternate.account is None
                 and server.seen == EXPECTED and server._challenge is None and bool(server.account["token"]))
        server.account = None
    return valid and all(service.socket.fileno() == -1 for service in (server, alternate))


if __name__ == "__main__":
    if not run(sys.argv[1:]):
        sys.exit("Transport failed")
    print("Transport fixture closed")
