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
    "Transport challenge checked",
    "Transport retry checked",
    "Transport closed",
)
EXPECTED = [
    ("GET", "/api/config", 200),
    ("POST", "/identity/connect/token", 400),
    ("POST", "/identity/connect/token", 200),
]
FORM = {
    "grant_type": "password", "client_id": "desktop", "scope": "api offline_access",
    "username": helpers["EMAIL"], "password": "fixture", "deviceType": "8",
    "deviceIdentifier": "00000000-0000-4000-8000-000000000001", "deviceName": "Transport fixture",
}
FACTOR = {"twoFactorToken": "246810", "twoFactorProvider": "0", "twoFactorRemember": "0"}


class ProbeHandler(fixture["Handler"]):
    def body(self, form=False):
        data = super().body(form)
        expected = FORM if len(self.server.seen) == 1 else {**FORM, **FACTOR}
        if not form or data != expected:
            self.server.failed = True
            raise ValueError()
        return data

    def reply(self, status, payload):
        self.server.seen.append((self.command, self.path, status))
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
    with ProbeServer(("127.0.0.1", 0), ProbeHandler) as server:
        server.account = fixture["registration"](helpers["registration"]())
        server.seen = []
        env = {key: os.environ[key] for key in ("PATH", "SystemRoot", "TEMP", "TMP") if key in os.environ}
        env["NONA_BITWARDEN_TEST_PORT"] = str(server.server_port)
        thread = Thread(target=server.serve_forever, args=(0.02,), daemon=True)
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
            thread.join()
        valid = (report(result.stdout) and not result.stderr and result.returncode == 0
                 and not thread.is_alive() and not server.failed and server.active == 0
                 and server.seen == EXPECTED and server._challenge is None and bool(server.account["token"]))
        server.account = None
    return valid and server.socket.fileno() == -1


if __name__ == "__main__":
    if not run(sys.argv[1:]):
        sys.exit("Transport failed")
    print("Transport fixture closed")
