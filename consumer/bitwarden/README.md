# Desktop vault port

This is an experimental, independently developed Angular consumer for the Nona
renderer. Use synthetic values only. Networking is disabled by default.
**Start sample session** opens disposable examples. **Create test
profile** creates an isolated, encrypted offline vault with example items.
The profile password is local to this experiment. Never use a real password,
personal vault, authenticator key or account credentials.

## Build

Use Node 22.22.3 with npm and Git. Run from the compat repository root. The
pinned client uses Angular 21.2.20. This port compiles its selected sources
with the compat row for Angular 21.2.27, TypeScript 5.9.3 and RxJS 7.8.2.

The installed consumer pins Angular Common and Forms to 21.2.27 in
`build.mjs`. npm checks their integrity and installs the matching
`@angular/platform-browser` development dependency for Forms' peer
requirement. The bundle checks reject any runtime import of that package.
The resulting
`consumer-lock.json` records the installation. This pin belongs to the
Desktop consumer and leaves the shared package's peer requirements unchanged.

```sh
git init out/upstream
git -C out/upstream fetch --depth=1 https://github.com/bitwarden/clients.git 6fdd01bf2bdcee11012e77942ebdff66062b3296
git -C out/upstream checkout --detach FETCH_HEAD
node consumer/bitwarden/inventory.mjs out/upstream > out/desktop-inventory.json
npm ci --prefix matrix/21 --ignore-scripts
npm run build:bitwarden -- out/upstream
npm run test:bitwarden
npm run test:profiles
npm run test:profiles -- --change-password
npm run test:profiles -- --switcher
npm run test:profiles -- --ssh
npm run test:profiles -- --history
npm run test:profiles -- --connection
python3 ci/bitwarden-hint.test.py
python3 ci/bitwarden-authenticator.test.py
python3 ci/bitwarden-device.test.py
python3 -B ci/bitwarden-sessions.test.py
python3 ci/bitwarden-revision.test.py
python3 -B ci/bitwarden-my-items.test.py
python3 ci/bitwarden-send.test.py
npm run test:server
node consumer/bitwarden/sdk/http.test.mjs
npm run test:server -- --authenticator
npm run test:server -- --authenticator --close-after-submit
npm run test:server -- --new-device
npm run test:server -- --new-device --authenticator
npm run test:server -- --new-device --authenticator --switch-challenge
npm run test:server -- --new-device --close-after-submit
npm run test:server -- --devices
npm run test:server -- --ssh
npm run test:server -- --history
npm run test:server -- --background
npm run test:server -- --team-code
npm run test:server -- --my-items
npm run test:server -- --send-link
```

By default the build above packs the current compat checkout. The forms
job uses that path. To reproduce the full Desktop job using the exact
[compat v0.2.0 archive](https://github.com/nona-friends/angular-nona-compat/releases/tag/v0.2.0),
replace the build command with the two commands below. The builder checks
SHA-256 before installation and compares the SHA-512 integrity in the
consumer lock with the selected archive. A mismatch stops the build.

```sh
curl -fSL -o out/angular-nona-compat-0.2.0.tgz https://github.com/nona-friends/angular-nona-compat/releases/download/v0.2.0/angular-nona-compat-0.2.0.tgz
NONA_COMPAT_ARCHIVE=out/angular-nona-compat-0.2.0.tgz npm run build:bitwarden -- out/upstream
```

The hosted Linux build uses Ubuntu 24.04 x86-64, GTK 4.14+, tar, file,
GNU time and the Nona 0.38.0 source compiler. Switch to Node 26.9.0 for
the compiler only, after the Angular build and tests above. The script
builds from a temporary archive and checks the pinned revision.

```sh
git init out/nona-v038
git -C out/nona-v038 fetch --depth=1 https://github.com/nona-friends/nona.git 3a785121c27273241c9b92d2efe42c8dbde96958
git -C out/nona-v038 checkout --detach FETCH_HEAD
mkdir -p out/21
cp out/bitwarden/desktop.js out/21/probe.js
bash ci/bitwarden-desktop.build.sh 21 out/nona-v038
cp out/21/probe out/bitwarden/desktop
./out/bitwarden/desktop
```

The one-step `npm run build:bitwarden -- out/upstream --elf` path uses
the published self-hosted compiler with a 900 second timeout. The
[standalone SDK check](sdk/COMPILER.md) timed out on that path.
The source compiler built the SDK probe and Desktop at an earlier
[revision](https://github.com/nona-friends/angular-nona-compat/actions/runs/51967205942).
See [the report](../../REPORT.md) for the separate execution results.

### Running the CI build

The `desktop` job packages the ELF, compat archive, corresponding source archives, notices,
dependency lock, upstream revision list and SHA-256 checksums as
`desktop-build-ubuntu-x64`. This is a build artifact. Check the results
of the four GTK jobs for that same workflow run before relying on it.
In a clean directory on Ubuntu 24.04 x86-64 with GTK 4.14 or later,
extract the archive and run the following in a graphical session.

```sh
sha256sum -c SHA256SUMS
chmod +x desktop
./desktop
```

For X11 acceptance, each job verifies the same downloaded artifact.
`sample` checks the disposable session, `offline` runs two processes
against the same private directory, and `remote` and `switch` each use
two independent disposable loopback services. Each has a separate `desktop-gtk-<suite>` archive with
library versions, timing, lifecycle markers and exit status. To reproduce
one job from the repository root after extracting into `out/native` use
the following and substitute `offline`, `remote` or `switch` for `sample` as needed.

```sh
suite=sample
(cd out/native && sha256sum -c SHA256SUMS && chmod +x desktop)
mkdir -p "out/receipts-$suite"
docker run --rm -v "$PWD/out/native/desktop:/native:ro" \
  -v "$PWD/ci:/ci:ro" -v "$PWD/out/receipts-$suite:/receipts" \
  ubuntu:24.04 bash /ci/bitwarden-desktop.sh "--$suite"
```

### Checking the sign-in and export forms

The separate `forms` job builds the [input test](form-host.ts) with the
same installed package, original anonymous layout, device verification
template, Authenticator component and original Desktop export and
master password dialogs.
Its lockfile excludes the SDK.
Run these commands from the repository root with the pinned client checkout
above. Use Node 22.22.3 for the AOT step and a Linux x86-64 host for GTK.

```sh
npm run build:bitwarden -- out/upstream --form-only
node consumer/bitwarden/form.test.mjs
mkdir -p out/bitwarden-form/receipts
cp out/bitwarden-form/form.js out/bitwarden-form/probe.js
bash ci/build-elf.sh bitwarden-form
docker run --rm -v "$PWD/out/bitwarden-form/probe:/native:ro" \
  -v "$PWD/ci:/ci:ro" -v "$PWD/out/bitwarden-form/receipts:/receipts" \
  ubuntu:24.04 bash /ci/bitwarden-desktop.sh --check-form
```

This checks masked GTK input, validation, replacement, Enter, a button
submission, dialog cancellation, reopening and normal shutdown on X11.
The test host accepts fixed synthetic values without starting a session.
Its export callback returns a test receipt without writing a file.
The password callback checks the two synthetic values, reports success
and verifies that the dialog closes without retaining any fields. Only
the full Desktop scenario exercises the SDK, HTTP requests, unlock and
sync together.

### Isolated server

`npm run test:server` uses Python 3.11+ to run a disposable service on an
ephemeral IPv4 loopback port. The test launches the AOT application in a
controlled GUI adapter. The application never starts the service. The
Linux X11 workflow also runs an independent session through the ELF.
For a short registration, sign-in and lock check run
`npm run test:server -- --registration` after rebuilding the consumer.
Use `npm run test:server -- --registration-recovery` to reject the first
login after account creation and check sign-in without another registration.
The `--background` test invokes the actual scheduled callbacks without a
five-minute sleep. It exercises an unchanged revision, a server-side delete
and restore, an open editor, an interrupted request and revoked access.
The `--team-code` test creates a disposable organization, shared folder
and encrypted login. One synthetic sync response grants that item access
to verification codes. It exercises the copy button and Ctrl+T using the
saved record while the editor holds an empty draft key. The next full
sync removes the test grant and the command.
For a manual test, start the following command in a separate terminal.

```sh
python3 -u ci/bitwarden-desktop.server.py
```

The service prints its port. Set `NONA_BITWARDEN_TEST_PORT` to that number
for a single launch of `./out/bitwarden/desktop`. Choose **Register on test
server**, a lowercase alias and a fresh synthetic password. The test domain
is fixed to `example.invalid`. Stop the service with Ctrl+C to discard its
one account. No external address, link delivery or public account is supported.
Treat all local processes as trusted. This fixture uses HTTP, has no TLS
or server authentication and checks shapes and an opaque verifier only.
It cannot establish interoperability with an actual Bitwarden deployment.

To test server selection, run a second instance of the same Python command.
Set `NONA_BITWARDEN_TEST_ALT_PORT` to its distinct port alongside
`NONA_BITWARDEN_TEST_PORT` for the same Desktop launch. Select **Sign in
to test server** and choose **Local A** or **Local B** under **Test
environment**. The password hint screen offers the same choice before
login. Both entries show the loopback address and port. Changing the
selection clears the draft and refreshes registration availability.
**Create test account** uses the selected service. The choice lasts until
the process exits. An unlocked account, the lock screen and its password
hint stay on the original service. Return to the profile list and open
sign-in again to change services.

The second port alone leaves the app offline. With only one valid port
the address stays fixed. Neither cloud servers nor manually entered URLs
are accepted. Run `node consumer/bitwarden/environment.test.mjs` after
building the consumer to check both disposable services and the AOT UI.

For a synthetic two-step login, start the fixture with
`python3 -u ci/bitwarden-desktop.server.py --authenticator`. After entering
the test password, type `246 810` in **Authenticator code** and press Enter
or **Continue sign in**. Use **Back to sign in** or Escape to cancel. Each
challenge allows one reply for the same account and device within two
minutes. A new sign-in, including after lock, needs a fresh challenge.
The fixed code exercises the screen and protocol only. No authenticator
seed, trusted device, recovery code or real second factor is involved.

Add `--new-device` to the fixture command to exercise device verification.
Enter `369258` in **Verification code** or select **Resend code** once and
enter the replacement `147258`. Press Enter or **Continue logging in**.
The two-minute deadline stays in effect after a resend. Back, Escape,
expiry or a wrong reply requires signing in again. With both flags, a
separate Authenticator prompt follows device verification. The fixture
sends no email and never skips challenges based on device history.

The [device component](src/device-verification.ts) uses the original
[verification HTML](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/auth/src/angular/new-device-verification/new-device-verification.component.html)
and back-button service. Angular Reactive Forms validates six ASCII digits
and dispatches `ngSubmit`. Native directives bind the submit handler and
mask the field before widget creation. GTK supplies committed input, so
the component sets `COMPOSITION_BUFFER_MODE` to `false` to skip browser
user-agent detection. Pasting text still requires explicit submission.
The web component's router and five-minute session service are absent.

The pinned SDK's `PasswordLoginRequest` lacks these verification fields.
The [transport](sdk/http.js) holds the original SDK login open while
[Bitwarden's response and request models](src/two-factor.ts) handle
specific HTTP 400 replies. It can append
[`newDeviceOtp`](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/common/src/auth/models/request/identity-token/password-token.request.ts)
once, followed by at most one
[Authenticator reply](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/common/src/auth/models/request/identity-token/token.request.ts).
Only a pending device prompt gets a resend action. The transport takes
the synthetic email and opaque verifier from the original form and sends
them to the fixture without exposing the verifier to the component.
The fixture requires the additional `X-Test-Device` header with the
attempt's temporary device ID. This keeps an old HTTP request from
changing the next login's code. The header is specific to this test service.
The SDK processes the final response. Registration, other grants and
failed codes are never retried automatically.

Only the explicit loopback mode reads `GET /api/config` on startup.
The pinned `ConfigApiService`, `ServerConfigResponse`, `ServerSettings`
and `DefaultServerSettingsService` determine whether to offer registration.
The fixture accepts one account. **Register on test server** and the
**Create test account** link from sign-in are available while registration
is allowed and verification by email is disabled. A missing or malformed
configuration hides both actions. Sign-in stays available. Use **Refresh
server settings** to retry. The adapter accepts only two boolean settings
and rejects extra service URLs.

### Sign-in layout

The original [anonymous layout template](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/components/src/anon-layout/anon-layout.component.html)
runs through Angular AOT with `NgTemplateOutlet` and the pinned i18n pipe.
It projects the primary form, account menu, secondary actions and footer.
The title, actions and read-only hostname follow the active screen. A
local account menu is available on login, signup, password setup, hint,
lock, timeout, device verification and Authenticator when a recent offline
alias exists. Returning from the menu keeps the valid alias and clears
password drafts. **Switch account** during either challenge cancels the
sign-in and any pending resend. Profile selection waits for the SDK client
to close. **Cancel** returns to password entry. A new sign-in requires a
fresh challenge. A completed registration stays on the test service.

The build uses `--no-platform-browser` for both the test and application
entry points. The original `AuthRoute` constants identify the pages. The
[native host](src/auth-layout.ts) supplies text headings. A
[native selector](src/environment.ts) occupies the environment slot.
It does not load the original web picker, Router, browser shell, SVG
or utility styles. Route names
are derived from the existing state and cannot authorize a session.

### Registration and hints

**Continue registration** follows the pinned Desktop
[registration start flow](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/angular/src/auth/registration/registration-start/registration-start.component.ts)
for a server with email verification disabled. **Already registered? Sign in**
takes a valid alias directly to sign-in. The initial request contains the
test address, a null name and no marketing opt-in. No password is requested
until the fixture returns a one-time token bound to that address. The
in-memory token expires after five minutes. Starting over replaces it.
A 204 or null response indicates a mail-based flow which stops here.
There is no mail delivery, verification link or claim of verified ownership.

**Change registration alias** clears the pending password and token.
The SDK submits the current token during registration. The client never
retries a finish automatically. If registration succeeds but sign-in
fails, it returns to sign-in with only the alias filled in.

Registration offers **Add synthetic password hint**. Enabling it sends
the fixed text “Synthetic reminder” to the test service. There is no
free-form field. The form and SDK adapter reject a password identical
to the selected hint. On the sign-in screen, **Get password hint** clears
the password and retains a valid alias. The native form sends the pinned
`PasswordHintRequest` without credentials. The alias stays fixed while a
request is pending and when returning from a locked account. Valid test aliases receive
the same response. The fixture records one in-memory flag for a matching
account with a hint and sends no mail. This flag is unavailable over HTTP.

The SDK creates V2 account keys, prelogs in, signs in and opens the vault
using its default password KDF. Tokens stay in memory for at most an hour
of allowed API use. Lock clears the client and requires another sign-in.
The fixture enforces its own expiry and invalidates old tokens at sign-in.
On expiry the native timeout screen offers **Return to sign in**.
The client checks the profile and wrapped account state against login,
validates identifiers, permissions and folder references, then decrypts
every record before replacing the displayed snapshot. **Sync now** fetches
a full snapshot. Each successful write also reloads the snapshot. If the
reply is lost, sync before another write to avoid duplicates. This mode
has no offline cache, key rotation or bulk edits.
Settings here last only for the session.

**Background checks.** After sign-in, the isolated session schedules a
one-shot timer every five minutes. It checks `GET /api/accounts/revision-date`
while the vault list is idle. The client samples the same server value
before each full read and records it only after validating and decrypting
the snapshot. This avoids relying on matching client and server clocks.
An unchanged revision avoids another snapshot. A change while editing
waits for the next eligible check. Use **Sync now** for an immediate read.
Background work does not renew the inactivity timeout. Lock or close
cancels the timer and outstanding request. A revoked account locks the vault.

This schedule is specific to the one-hour fixture. The pinned Desktop
`messaging.main.ts` uses a five-minute timer, but `app.component.ts` applies
a six-hour threshold. Its notification service also handles push and
reconnect. The port has neither a push connection nor incremental updates.

### Devices on the isolated server

After a successful server login open **Devices** from the vault sidebar.
The [original Desktop dialog](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/auth/device-management/device-management-dialog.component.ts)
contains the [shared compact list](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/angular/src/auth/device-management/device-management-item-group.component.html).
Angular renders the first login, current session and recent activity using
the selected window language. **Refresh devices** reads the list and the
current device by its login identifier. The [adapter](src/device-data.ts)
checks account ownership, unique IDs and the current session before display.

Lock the vault, sign in again and reopen **Devices**. Each successful
fixture sign-in has a fresh identifier. The service keeps up to 32 entries
in memory for one test account. It allows only one active bearer. Earlier
entries are history. **Remove device 2** and **Remove from history** drop
one past test entry. The client checks the new list before confirming
success. A failed request clears the list until a manual refresh. An
authorization failure locks the account.

These controls exercise the isolated device endpoints. No real device
is signed out. There is no device enrollment, trust, login approval or
persistent identity. The current session cannot be removed. The sample
and offline profiles never request a device list.

### Organizations on the isolated server

In **Shared folders**, choose **Create test team**. Add a shared folder,
open it and create an item. Use **Assign collections** to change its
memberships. To transfer a personal record, choose **Share item**, select
the team and one or more folders, and confirm the change of ownership.
The record can no longer be moved back. Changing the destination clears
both the selection and the confirmation. The vault and folder filters use
the upstream `matchesVault` and `matchesSharedFolder` predicates.

The fixture creates up to three single-member teams through a local
provisioning endpoint. **Create test team** grants owner access. It does not
invite people, create subscriptions or contact an external service.
The SDK generates the organization keys, opens the wrapped member keys
on sync, encrypts collection names and performs team item creation,
ownership transfers and collection updates. The fixture retains the
wrapped member key in memory. The service has no copy of the decrypted
record or folder name.

Slash-separated names group related folders for counting. A parent
counts an active item once even when it belongs to multiple descendants.
Opening a folder filters on its own ID. Only empty leaves can be removed.
The folder label prefix leaves 1,014 UTF-8 bytes for the name. The trash
and confirmation screens identify the owner. Failed writes or refreshes
while shared data is open lock the vault.

### My items in a managed test team

Choose **Shared folders** and **Join managed test team** once to add a
confirmed user membership. Open **My items** and create a secure note.
The team owns the note. **All vault items** shows the rest of that
organization. **Folder · Team workspace** opens the ordinary shared
collection. The member may use it but cannot administer collections.

The SDK evaluates the organization data ownership policy. While it
applies, choose an organization destination before creating or importing
items. Existing personal records stay personal. You can view them and use
list actions. To edit the contents, first confirm **Share item**. The
fixture cannot inspect the encrypted contents to enforce the edit form's
restrictions. No automatic transfer runs.

The client binds each **My items** view to the member's default collection
ID before using the pinned [filter](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/vault/src/utils/vault-filter-predicates.ts).
For this fixture the encrypted names include the organization ID and
collection ID. The client checks both and the expected name for the
collection type, even on the first sync.
**Assign collections** can keep both memberships. Removing the last
assignment to **My items** requires confirmation. Once an item is only
in shared folders, it cannot be reassigned to **My items**. An unexpected
change of member or default collection ID, a missing policy or loss of
the managed membership locks the open session.

Only one such membership and one specific policy configuration are
supported. Additional policies and roles, hidden passwords, delegated
access, offboarding, changes to wrapped keys within a session and
organization archives remain outside this test scenario.

### Text Send on the isolated server

**Send** supports unauthenticated text entries inside the fixture. Create,
edit, hide or disable a text, add private notes, set expiry and deletion
times and an access limit, search by name or delete it. The ordinary list
and editor omit access IDs and keys. Open an active Send and choose
**Show test link** to request a link explicitly. **Hide link** removes
the read-only link view. This action does not write or clear the system
clipboard. Use disposable test data in a private session only.

On the start screen of a second instance connected to the same loopback
port, choose **Open Send link**. Enter the link and press Enter. The
client accepts only the configured IPv4 loopback origin followed by
`/#/send/<accessId>/<key>`. The SDK requests a grant with the access ID,
retrieves the encrypted text and uses the fragment key locally in
`SendReceiveClient.decrypt_send_access`. It needs no signed-in account.
The recipient receives no private note, owner key or email address.
For hidden content, **Show text** mounts a read-only text view.

The fixture accepts only text Sends without additional authentication.
It issues a single-use grant valid for up to five minutes. A new grant
replaces the previous one for the same Send. A successful retrieval
consumes an access even if later local decryption fails. The server checks
the limit, revision, disable flag, deletion and expiration dates at
redemption. It has no scheduled deletion worker or external delivery.
The `--send-link` test uses two independent Angular applications and checks
the HTTP boundaries, grant replay, access counters and cancellation.

### Local profiles

The default store is an in-memory map of sealed profiles. Locking preserves
the encrypted state. Closing the process discards it. On Linux, set an
explicit private directory to exercise persistence and encrypted export.

```sh
export NONA_BITWARDEN_TEST_DIR="$(mktemp -d)"
./out/bitwarden/desktop
# After creating and locking a synthetic profile, reopen it in the same shell.
./out/bitwarden/desktop
```

Use a directory owned by the current user with mode 0700, a canonical
absolute path and trusted ancestors. An invalid directory disables profile
access. Profile names are visible in the filenames. Files have mode 0600.
An exclusive staging file and an expected-version check protect cooperating
writers. A crash can leave an `.enc.lock` file, which blocks further writes.
There is no fsync guarantee or protection against an attacker running under
the same UID. Each payload is limited to 8 MiB. Export writes a separate
password-protected JSON file to the same directory. Keep test credentials
separate. The SDK's export format differs from the local profile format.
An export requires the profile password first, followed by an independent
password for the exported file.

### Change a local master password

Open an offline test profile and choose **Settings**, **Security** and
**Change master password**. Save other settings first. Enter the current
test password, a different one and its confirmation. This client accepts
12 to 1,023 Unicode code points for the replacement. An input at GTK's
1,024-character limit might already have been truncated.

Angular compiles the pinned [Desktop dialog](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/auth/password-management/change-password-dialog.component.ts)
and its [template](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/auth/password-management/change-password-dialog.component.html)
unchanged. The [native child](src/change-form.ts) uses reactive forms and
the original [compareInputs validator](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/auth/src/angular/validators/compare-inputs.validator.ts).
The build extracts the flow enum and provides a local dialog reference.
The SDK opens the user key with the current password and wraps the same
key with the replacement. Only `wrappedUserKey` changes in the profile.
Saving requires the version read at unlock. A failed write or conflicting
version clears the form and leaves the stored version alone.

Success removes this profile's session PIN and locks the vault. Use the
new test password at the next unlock. Older copies of the file still use
their own passwords. There is no server password update, forced reset,
password hint, breach lookup, strength estimate, policy evaluation or
key rotation in this flow.

### Unlock with a temporary PIN

After opening an offline test profile, go to **Settings**, choose
**Configure PIN** and verify the profile password. Use a synthetic PIN
with at least four Unicode code points. Letters are accepted. Whitespace alone
is rejected. **Change PIN** and **Disable PIN** also require the password.
Save pending settings changes before entering this flow.

The app uses the pinned client's `UnlockMethod` and the SDK's
`enroll_pin` and `initialize_user_crypto` with `pinEnvelope`. It keeps
the envelope, account binding, PIN length and remaining attempts in
memory. No PIN state is added to the sealed profile or backups. The
local adapter requires the profile password after process restart.
Before-first-unlock PIN, managed policies, biometrics and remote PIN
sessions are unsupported.

The [Desktop lock component](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/key-management-ui/src/lock/components/lock.component.ts)
uses `requestSubmit()` when the input reaches the enrolled length.
The native form follows that behavior, counting code points to match
the GTK entry. **Use password** is available at any time. Only an SDK
`WrongPin` response consumes an attempt. If the profile ID or wrapped
key has changed, the old session PIN is discarded immediately.
Five rejected attempts end the local session, clear that
alias from the recent menu and drop its PIN. Select the stored profile
again and enter its password. Other profiles keep their own sessions.

### Switch offline profiles

After opening an offline profile choose **Switch account** to add another
profile or reopen a recent one. A switch clears the visible vault, closes
the previous SDK client and requires the destination password or PIN. The menu
is also available from the lock screen. **Forget** removes an inactive
alias from this menu and discards its session PIN. It leaves the profile available on the start
screen. The five-entry menu and its ordering live for one process. Other
test server sessions are excluded.

The client uses the pinned
[DefaultAccountSwitcherService](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/common/src/auth/account-switcher/default-account-switcher.service.ts)
and its authentication status enum. Local adapters provide RxJS snapshots
of aliases, order, status and a synthetic environment. The menu retains
no passwords or user keys. Only one vault can be unlocked at a time.

The [initials component](src/avatar.ts) displays the first two uppercase
characters of each valid local alias. The build extracts the single-word
initials logic from the [Desktop avatar](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/components/avatar.component.ts)
and the ID color and contrast methods from the [common utilities](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/common/src/platform/misc/utils.ts).
The native `NText` component renders the letters on a rounded background.
The full alias and status remain visible even when two badges match. The
menu accepts no remote image, SVG or user-supplied color.

### Export and restore synthetic data

**Export vault** writes a password-protected personal JSON export.
On the isolated server this reads the last complete synchronized snapshot.
It requires the test account password first. Selecting a shared folder
does not include team records. The export includes all personal folders
and ignores the current search. Sync after any interrupted write.

The selectorless [Desktop dialog](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/tools/export/export-desktop.component.ts)
and its [template](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/tools/export/export-desktop.component.html)
run through Angular's `NgComponentOutlet`. A dedicated vault screen hosts
the title, content and footer in the current window. The native
[`tools-export` form](src/export-form.ts) accepts only password-protected
personal JSON. Type the separate **File password** twice (12 to 1023
Unicode code points), then press Enter or choose **Export**. A full
1024-character GTK input could be truncated, so the form rejects it.
The footer button
targets the form by ID. Cancel removes the draft. A successful write
closes the dialog through its original success handler and shows the
filename. The profile check happens at dialog entry. A failed write or
withdrawn consent during a write returns to the list and a new attempt
requires a fresh profile check. There is no organization export or
attachment download.

The [pinned SDK serializer](https://github.com/bitwarden/sdk-internal/blob/e5d44db24d3a9f49ada86a60b374036a38903b76/crates/bitwarden-exporters/src/json.rs)
supports logins, secure notes, cards, identities and SSH keys. It omits
archive status. Trash is excluded. Bank accounts, passports and driver's
licenses are excluded and trigger an explicit **Allow partial export**
confirmation. At least one eligible item is required. Before saving, the
app opens the result with the supplied password, checks item IDs and types
and folder IDs, and verifies that the restore preview can read it. Keep
the original profile. This export cannot replace it.

Choose **Import data**, **Bitwarden encrypted JSON**, then **Continue
import**. The reader finds the resulting `bitwarden-export-<uuid>.json` files
from the same private directory. The UUID must be lowercase. The owner
and mode requirements above also apply to backups. Enter the export
password and choose **Preview backup**. Offline, confirming appends new
items in a single profile save. Existing folder names are reused exactly.
Archived items return as active items. Repeating a restore creates
duplicates. Cancel discards the preview.

The reader accepts the two password-protected envelopes produced here.
Offline exports use Argon2id with 32 MiB of memory, six iterations and
parallelism four. The V2 test account uses PBKDF2 with 600,000 iterations.
Other parameters are rejected. The reader follows the
[pinned client key service](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/legacy-crypto/src/services/default-key-generation.service.ts)
using the SDK and `@noble/hashes` from the client lockfile. The reader
rejects other envelopes, passkeys, shared items and unknown fields.
Limits are 8 MiB per file, 1,000 items and 1,000 folders per backup,
100 addresses and 100 custom fields per item and five history entries.
These tests use only exports of synthetic profiles produced by this port.

Single-line editor values must fit 1,024 Unicode code points. Multiline
values must fit 65,535 UTF-16 code units. Folder names must also fit
1,024 UTF-8 bytes and omit the record and unit separators used by Nona.
The app rejects incompatible data before passing it to the editor.

### Import a synthetic CSV

In the private test directory create a UTF-8 file in Bitwarden's personal
vault CSV format. Use a new directory for the example below. CSV contains
readable values. The importer leaves the source file in place.

```sh
(
  umask 077
  printf '%s\n' 'folder,type,name,notes' 'Work/Test,note,Test entry,Synthetic example' \
    > "$NONA_BITWARDEN_TEST_DIR/bitwarden-import-example.csv"
)
```

Open an offline profile, select **Import data**, choose **Bitwarden CSV**
and press **Continue import**. Choose the file, review the counts per item
type and the number of new folders, then confirm. The importer reads regular files named
`bitwarden-import-<label>.csv` with a 1–48 character ASCII label of letters,
digits, hyphens and underscores. The file must have mode 0600 and the same
owner as the private directory. Only logins and notes are supported. The
limits are 1 MiB, 1,000 records, 1,000 new folders and 100 addresses or
custom fields per item. Existing folders are reused by exact name. Each
record receives a new ID, so repeated imports create duplicates. CSV custom
fields have no type and become text. A malformed or unsupported row rejects
the complete batch. An accepted batch is saved as a single profile change.

Both readers use the same two-step flow offline. Search narrows the available
source formats. A hidden selection cannot continue. **Back to sources**
or Escape on step two clears the preview and password and retains the
source selection. Confirming or cancelling returns to the original
vault view with its search and folder filter. The selected folder filters
the results only. The records use the folder paths in the file.

### Import to a test account or team

Enable both the isolated server and the private test directory. After
previewing a personal file, choose **My vault** or an owned team and one
managed shared folder. An open team folder supplies the initial choice.
With a managed membership, **My vault** is unavailable. Choosing that
team imports into **My items**. Owner teams keep their folder selector.
As in the pinned [import service](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/importer/src/services/default-import-destination.service.ts),
this policy also requires at least one collection the user manages in any
organization. Create a test team as owner and add a shared folder first.
An empty owner team alone does not enable import.
Review the destination and check **Confirm sharing imported items** to
transfer ownership to the team. Changing either choice clears consent.
**Back to file** discards the staged items and preserves the filename.
No password is retained. **Cancel** leaves both vaults unchanged.

**Confirm server import** uses the SDK to encrypt the batch. The pinned
[ImportApiService](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/importer/src/services/import-api.service.ts)
sends one personal or organization request to the isolated service.
The server assigns new item IDs and stages all rows before committing.
It validates structure and access. It cannot verify the encryption key
or read names. Folder paths from the file stay personal even for shared
items. Matching folders are reused. The app checks the owner, collection
and personal folder of every imported item on full sync, then opens the
destination. A lost response requires inspecting the vault before retrying.

Only the signed-in account, up to 1,000 items and 1,000 referenced folders
per batch are supported. The encrypted request and resulting sync snapshot
must each fit 8 MiB. Multi-collection and cross-account imports are pending.

### Copying fields

Use **Copy** next to a saved item and choose a field. The first use
shows a warning even when only one field is available. Selecting a field
and completing any password prompt allows direct actions until lock or
the end of that session. The button stays disabled on empty items.
SSH keys always use the picker. The trash has no copy action.

In **Settings → General**, choose **Show quick copy actions in vault**
and save to display separate buttons for logins and cards. The default
is a combined button. This choice lasts across profiles in the same
window until exit. It does not grant clipboard access in another session.

Use synthetic values only. Other programs can read the system clipboard.
The Nona 0.38.0 window API only writes text. It cannot check whether
another app has replaced the selection. The port leaves the selection
untouched on timeout, lock and exit. Clear test data manually in the
isolated session. Desktop's conditional auto-clear is still missing.

For items with password confirmation enabled, the pinned protection
table determines which fields need verification. A pending operation
keeps the field name and record ID. The app checks the active session
and record again before writing. If a write to the server loses its
reply, sync before copying. Copying a verification code requires an
explicit entitlement on a matching organization login. The default
fixture grants none. The action never copies the authenticator seed.

### Search and shortcuts

**Settings** starts on **Security**, the first page in the pinned
[page registry](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/accounts/settings/settings-pages.ts).
The [Desktop navigation template](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/accounts/settings/settings-nav.component.html)
lists **Security** and **General**. The native group adds **All settings**.
Changing pages preserves the draft until **Save settings** or **Cancel**.
Search spans both sections. Open a matching setting and use **Back to
results** to return without losing your draft. Choose a timeout preset or
enter a custom number of minutes. Zero disables the inactivity timer only.
Changing sections preserves edits, including invalid values. Save is
disabled until the whole draft is valid. Cancel discards changes.
The timeout and language controls use the original Desktop select card.
The timeout hint remains visible while editing a custom duration. An invalid
duration adds the error above the minutes field.

### Window language

In **Settings → General → Language**, choose **ru - русский** and save.
To return to English, open **Настройки → Основное → Язык**, choose
**По умолчанию** or **en - English** and press **Сохранить настройки**.
The choice affects vault navigation, list controls, settings, settings
search and the lock title. Search for `язык` from Security to reach the
language setting directly. The current vault query and item data stay
intact. Changing only the language leaves the encrypted profile untouched.
When a draft also contains profile edits, the language changes only after
those edits are saved. Cancel discards a draft. The default is English, independent of
the operating system. The choice belongs to this window and survives
locking until the window closes. Editors, account forms, diagnostics
and several tools still contain English. Theme and startup options
remain unsupported.

### Vault search

By default search matches all terms against item names, summaries, host
names and ID prefixes. Prefix a query with `>` to use Lunr. For example,
`>+name:project +login.username:dev*` requires both terms.
`>type:login folder:work -favorite:true` filters by metadata. Use
`>notes:headphones` or `>fields_joined:park` to include notes or text
custom fields explicitly. Hidden field values, password history, passwords,
authenticator seeds, URI credentials and query strings stay out of the index.
Address matching rules are stored, including regular expressions. No
expressions are executed and there is no autofill.

The query limit is 256 characters and 12 clauses. Use up to four
wildcards at the edges of terms of at least two characters. The index is
limited to 5,000 records, one million UTF-16 code units of selected fields
and 1,024 code units per token. Results retain the vault's sort order.
Fuzzy search, boosts and ranked results remain unsupported.

Enable **Require profile password** in **Folder & notes** for a local
confirmation before editing or changing an item, including bulk changes.
Protected records are searchable by name only. The profile stays unlocked
in memory during the prompt. This is a UI check, separate from vault locking.

In **Generator → Username**, **Plus addressed email** adds eight random
characters to a synthetic address, extending any existing tag. **Catch-all
email** uses a random name or a manually entered test hostname such as
`shop.example.invalid`. Only `example.invalid` mailboxes are supported.
Applying a generated username leaves the drafted password intact. The
generator contacts no provider and sets up no forwarding.

### Generator history

Open **Generator history** in the generator or its embedded editor. Each
successful generation, including the initial suggestion, adds a masked entry.
The newest 200 distinct values are retained. Browse three per page, reveal
an individual entry or confirm a one-time clipboard write. Other applications
can read the system clipboard. Locking and clearing history leave the clipboard
untouched. **Confirm clear** removes the history but keeps the current draft.

The client compiles Bitwarden's pinned history list template and uses its
`GeneratedCredential` model and algorithm metadata. The adapter substitutes
two type dependencies in the model. The controls, prompts, paging and storage
are specific to this port. Offline test profiles keep the list in their existing
SDK-encrypted payload. It is excluded from personal exports. The sample and
isolated service use memory only, dropping the list at the end of the session.
The generator makes no network requests. Use synthetic values only.

### Passkey warnings in the sample vault

Choose **Start sample session** and **Test passkeys**. **App sign-in** opens
the missing credential message. **App registration** opens the duplicate
warning. **Vault sign-in** and **Vault registration** use the restricted
domain warning with different headings. The three responses use the original
Desktop templates, header, page layout, English and Russian messages and
dismissal callbacks. Use either close button or Escape. End session cancels
a pending response. These choices are unavailable in local and server profiles.

Each example creates a single, negative response in memory. The selected
case is a fixture input. There is no external requester, passkey lookup,
policy decision, authenticator, credential creation or assertion. The build
binds a request directly to each Angular component and omits the fallback
that resets an Electron window through the router. Native text and symbols
stand in for the SVG artwork. The test driver checks both headings and the
rendered synthetic domain on X11.

### Connection verification

In a sample session or offline profile, choose **Test connection**. The
built-in requester is always **Nona fixture**. Angular creates the pinned
Desktop `VerifyNativeMessagingDialogComponent` through its original `open`
method, dialog data token and template. The build trims just the indentation
around the projected heading. The AOT test requires the exact visible text
and accessible heading in both languages. The X11 driver checks for both
response buttons and the exact English heading before testing focus.
The native host uses an exclusive screen. The upstream translations interpolate the requester name in English
and Russian. **No** receives focus. **Yes** answers just the current test
request. Escape, lock, timeout, session end or closing the window deny it.

No external process or extension participates. The client registers no
native messaging host, sends no vault data and saves no trust decision.
The test confirms the UI decision only. Peer authentication and actual
native messaging remain open.

### SSH keys and the isolated approval dialog

Choose **New item → SSH key**, enter a test name and press **Generate SSH key**.
This uses the pinned SDK's `generate_ssh_key("Ed25519")`. The private key
stays out of the widget tree until **Show private key**. A second generation
requires **Replace SSH key**. **Cancel** or Escape keeps all three draft
fields. Save the record to keep it. Use only disposable test keys.

For an active, unshared SSH record in the sample or offline vault,
**Test SSH request** opens the original Desktop approval template. The
in-process fixture asks about a forwarded Git request. **Deny** gets focus.
Escape, locking and closing decline the pending request. **Authorize**
answers only that request. No SSH agent, signature, remembered permission
or external connection is involved. Archived, deleted and reprompted
records, incomplete entries and server sessions have no such action.

To check a generated key through a password-protected export and restore,
run `npm run test:profiles -- --ssh` and `npm run test:server -- --ssh`
after the installed consumer build. Both checks use an in-memory backup
picker, the original Desktop export form, the JSON preview and a fresh
unlock or sign-in. They verify two personal records, distinct IDs and
the same public fingerprint and private-key digest for both records.
The loopback service also assigns a new ID independent of the preview.

### List navigation

**Hide navigation** gives the list the space occupied by the sidebar.
**Show navigation** brings it back without resetting the query, current
page, filters or sort order. Leaving the session restores the expanded
layout. The header keeps **Lock vault** and, for server sessions, **Sync
now** available when navigation is hidden. The sidebar offers the vault
sections, generator, folders and settings. Server sessions add Send and
shared folders. Offline profiles have an account switcher. Import and
export need a profile and the private test directory.

The AOT build uses the original
[side navigation](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/layout/desktop-side-nav.component.html)
and [header](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/layout/header/desktop-header.component.html)
HTML. The [native Angular components](src/desktop-nav.ts) project the
title, commands and account action. Titles come from the current session
and list scope. There is no Router, avatar image, branded artwork, product
tour or navigation away from unsaved edits via the sidebar.

From the list, Ctrl+F focuses search, Ctrl+G opens the generator, Ctrl+N
starts a login and Ctrl+, opens settings. Ctrl+Shift with L, C, I, S or K
opens a login, card, identity, note or SSH key respectively. Ctrl+L locks
the active profile. Escape clears the list query or leaves a secondary
screen. In the editor it closes the generator or returns to details,
keeping the draft.

In an open saved login, Ctrl+U copies the stored username and Ctrl+P
the stored password. Ctrl+T requires an eligible verification code.
The app binds only available actions. The generator, confirmation
prompts and new records have none of these bindings. The first-use
dialog keeps unsaved changes in the editor. The commands always use
the saved record. Opening a protected login requires verification,
which stays valid for that editor only. See the
[Desktop commands](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/vault/app/vault-v3/vault.component.ts).

### Storage and build details

The offline profile uses the pinned SDK's default KDF, wrapped user key,
V1 account state and client-managed local data key repository. The SDK
encrypts ciphers and folders. The local data key seals their combined
payload and preferences. The public header includes an ID, KDF parameters
and wrapped keys. The local file format has no migration or recovery
support. It is specific to this build. No sync or server login occurs.
Locking discards unsaved edits and releases the SDK client and rendered
records. When PIN unlock is configured, its wrapped envelope remains
available for this process. Immutable JS strings cannot be reliably
zeroed. Do not rely on this preview for production secrets.

The build installs a fresh local package archive with the row's lockfile.
It reads an explicit set of source files from Git objects at the pinned commit.
The build writes the source map of upstream paths (`upstream.json`),
consumer lockfile, notices and bundles to `out/bitwarden`. The temporary
installed project is removed after compilation.
A separate test entry opens the same component with a controlled GUI adapter.
The GTK job uses the production entry and observes live controls through
AT-SPI with X11 input. A successful logical test covers only the adapter.
The initial window is 1180 by 820 logical pixels. The content minimum
is 1148, including the 172-pixel sidebar and a 16-pixel gap. The
small-window test resizes the sample, uses wheel input on the list and
login editor and checks that Ctrl+F restores the existing search field.

## Source boundaries

[Bitwarden clients at the pinned revision](https://github.com/bitwarden/clients/tree/6fdd01bf2bdcee11012e77942ebdff66062b3296)
provides the actual page, card content and item group components, vault
remount directive, cipher enumeration, filter predicates, pluralization,
ellipsis and card formatting pipes, custom field types and link IDs, the
EFF word list, Send deletion presets, generator limits, EmailCalculator, import vendor and
format tables, item type counts, Desktop settings state and search,
and the password hint and registration request classes.
The build keeps the [SSH dialog template](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/autofill/components/approve-ssh-request.html)
and extracts the form, request fields, namespace mapping and submit handler
from the adjacent TypeScript file. Native projection and a one-shot reply
replace the overlay. The build also adjusts the ellipsis pipe to keep
UTF-16 surrogate pairs intact when it truncates a label.
The build extracts the action types and per-field protection flags from
[the pinned copy service](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/vault/src/services/copy-cipher-field.service.ts).
It removes event reporting metadata in the generated copy. The field
picker, formatting and native write use the port's own components.
The configuration classes also come from the pinned Git objects. The
build changes one local variable annotation in its temporary copy of
`BaseResponse` from `string` to `string | null` to type its existing
null initializer under strict checking. The generated behavior is unchanged.
The temporary copy of `engine/email-calculator.ts` also gains three
type-only non-null assertions for named match groups. The build checks
the number of sites. The pinned SDK supplies the random characters.
The pinned `SettingsStateService` uses the original `SETTINGS_PAGES`
through `SETTINGS_STATE_PAGES`. Each page imports a native subset of the
sections. The navigation stays within the current window and skips the
rollout service and Router. The build takes both
the [Desktop settings card](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/accounts/settings/shared/settings-select-card.component.ts)
and its external HTML unchanged. Angular runs the card's required
content query and effect. Named projection distributes the label and
hint. The field container directive, error component and translation
pipe also come from the pinned sources. The package aliases expose a
small native control card, single select and form field module. This
subset omits CSS and required-field presentation. The label
becomes the dropdown's accessible name. Description IDs are present in
the logical tree. Nona 0.38.0 has no separate description property for
this control, so announcements of the hint and error remain unverified.

The build keeps the [appearance declarations](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/accounts/settings/general/appearance-settings-section.component.ts)
and replaces the restart hint for this native window. It extracts selected
messages from the pinned Desktop English and Russian catalogs. Each locale
uses one instance of the original [translation service](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/common/src/platform/services/translation.service.ts)
with an embedded loader. Its generated types allow the existing null
collator fallback and an unset initialization flag. The [native service](src/language.ts)
supplies the remaining labels for the supported controls. It never loads
language files from the network or from the user's profile.

The importer uses the client's format identifiers, extensions, API service, both import
request classes and index pairs. The local `upstream/` declarations provide
type-only interfaces for these dependencies, including the subset of encrypted
request fields used here, without loading the entire tools registry.
The adapter supplies a vault view
with numeric cipher types and the settings search entry interface.
The native adapter supplies the profile UI, item editor and event handlers.
It preserves multiple URI entries and match modes, and rejects partial
or permission-restricted views, attachments and passkeys. Local profiles
and personal backups reject shared items.
The adapter uses Lunr 2.3.9 for indexed search and Papa Parse 5.7.0 for
string input, pinned through the clients lockfile. The local adapters mirror
the supported parts of the client search and CSV services. They do not load
the full dependency graph of those services. The temporary installation
selects Papa Parse's standalone distribution to avoid Node streams. File
download, workers and browser file APIs are unused.

The application uses `@bitwarden/sdk-internal@0.2.0-main.1389` from the
clients lockfile. This is an unstable internal API. The application loads
the official JS fallback directly. `sdk-types.d.ts` declares its untyped
memory export. The build checks the generated binding's SHA-256 and adds
two buffer identity checks to the temporary installation. The JS fallback
can replace its memory buffer during growth while older views still have
nonzero length. The original binding read stale data after the first
profile key derivation. See `sdk/memory.mjs` and the regression in
`sdk/probe.js`. The cryptographic implementation and parameters are unchanged.

The desktop build also imports `sdk/http.js` into that generated binding.
The three module-local request, response and header types implement only
the SDK calls needed here. Nona provides the HTTP transport through
`globalThis.fetch`. No browser globals are installed. Each request checks
the explicit loopback port and method and path allowlist, rejects redirects
and uses a 15-second timeout and an 8 MiB response bound. The client uses
this transport for server settings, registration start, password hints,
profile, account revision checks, full sync, folder removal, fixture team setup,
collection administration and batch import. The SDK uses it for the
recipient grant and encrypted Send retrieval as well as the other write requests.
The fixture issues unique whole-second revisions to
match the [SDK V2 edit serialization](https://github.com/bitwarden/sdk-internal/blob/e5d44db24d3a9f49ada86a60b374036a38903b76/crates/bitwarden-vault/src/cipher/cipher.rs).

The build uses the open-source SDK package and the selected GPLv3 client
sources. It includes their notices and the licenses of Angular, RxJS,
tslib, @noble/hashes, Papa Parse and Lunr. The EFF long word list comes from the
[Electronic Frontier Foundation](https://www.eff.org/dice) via the clients
repository, reformatted as a TypeScript array under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
The artifact workflow packages compat, the selected client files and the
pinned open-source SDK source alongside the ELF. Separately licensed
directories are excluded. The adapter supplies native controls and a separate window title.
Bitwarden is a trademark of its respective owner.

## Coverage

Run `bash ci/bitwarden-transport.sh` on Ubuntu with Docker, Python 3 and
Node 22.22.3 to exercise the transport independently. The script compiles
the original HTTP adapter with the published Nona 0.38.0 compiler and
compares the Node control with a separate ELF in Ubuntu 24.04. Only the
loopback interface is available during the ELF run. The external Python
driver owns two synthetic services and validates the request sequence,
output markers and process exit. This probe has no Angular or SDK code.
It cannot establish that the full Desktop application compiles or runs.

The separate SDK probe uses the official JavaScript fallback from
[@bitwarden/sdk-internal](https://github.com/bitwarden/sdk-internal/tree/e5d44db24d3a9f49ada86a60b374036a38903b76).
It checks the SHA-512 from the clients lockfile, creates a profile and client,
generates a disposable test password, prints only status markers and frees
the handles. This exercises no account or network service. The Node control
exposes only Web Crypto randomness, text codecs and a logger to the SDK.
Use Node 22.22.3 with the matrix dependencies above to bundle the probe.

```sh
mkdir -p out
curl -fsSL -o out/sdk.tgz https://registry.npmjs.org/@bitwarden/sdk-internal/-/sdk-internal-0.2.0-main.1389.tgz
node consumer/bitwarden/sdk/build.mjs
```

On Linux x86-64 use Node 26.9.0, jq and the source checkout above to run
the instrumented compiler. The last command runs in an isolated Ubuntu
container without Node.

```sh
bash ci/bitwarden-desktop.build.sh sdk-probe out/nona-v038
docker run --rm --network none -v "$PWD/out/sdk-probe/probe:/probe:ro" ubuntu:24.04 /probe
```

The probe is independent of the GUI. Only a completed ELF run verifies SDK
compatibility with Nona. The probe job distributes only receipts.
Both jobs record the compiler input size and hash, wall time, maximum
resident memory and exit status separately from the runtime checks.

The static inventory lists 47 Desktop components and 79 route entries,
including wrapper, outlet and settings declarations. These counts are a
baseline for porting, separate from the executable checks.

Read `coverage.counts` in `out/desktop-inventory.json` after running the
inventory command. Each row in `coverage.routes` refers to the original
`routes` array by zero-based `routeIndex`. Entries in `coverage.components`
include the 19 external route targets as a separate group. Resolve a row's
`scenario` in `coverage.scenarios` for the supported scope, missing behavior,
source file and separate logical and GTK X11 test definitions. A changed
route, missing component or ambiguous test link fails the inventory check.

| Pinned source | Partial functional equivalents | Missing |
| --- | ---: | ---: |
| Route entries | 44 | 35 |
| Lazy routes within those entries | 3 | 0 |
| Desktop components | 44 | 3 |
| External route components | 13 | 6 |

The map describes functional overlap. Only login and password hints have
an environment selector. SSO and login with a device are still missing.
The account switcher appears in sixteen original route declarations.
Eight have partial equivalents here, including both verification steps.
Even the original select card counts as partial
because its host controls differ. The map alone establishes no passing
tests or complete routes. For the first native sample
session and its limitations see the [verification report](../../REPORT.md).

| Area | Exercised in the logical AOT test | Remaining |
| --- | --- | --- |
| Device history | Original dialog, compact device list, current device lookup, refresh and removal of past test entries | Device trust, approvals, persistent identity, real session revocation |
| Passkeys | Three Desktop denial dialogs in a sample session with four synthetic operations | Lookup, domain and exclusion rules, OS integration, creation and assertion |
| Native messaging | Original connection prompt with a single in-process requester, English and Russian, cancellation and denial on lock | External host registration, peer authentication and messaging |
| SSH | SDK generation and confirmed replacement, offline unlock and loopback sync, Desktop approval template in English and Russian | System agent, process and host identity, signatures, policy and remembered decisions |
| Desktop navigation | Projected title and account action, collapsible list sidebar, session-specific commands, retained search field and local profile initials | Routed navigation, breadcrumbs, remote avatars and product tour |
| Individual vault | Sample session, scoped list, sorting, basic and indexed search, paging, favorites, folders, archive, trash, restore, permanent delete, bulk operations, last five changes to passwords and hidden fields | Full search parity, attachments |
| Items | Encryption and recovery of all eight types, field copying and reprompt, multiple addresses and match modes, note editing, card display, custom fields, SDK verification codes | Conditional clipboard clearing, full field parity and validation, SSH agent, passkeys |
| Generator | SDK password and passphrase, local random username, plus and catch-all aliases, masking, apply, local and session history, failure without randomness | Policies, persistent service history and forwarding providers |
| Settings | English and Russian window language, section navigation, cross-section search, validation, quick copy, switches, timeout presets, custom minutes and page size | Full translation, appearance and startup controls, persistent global display settings, routed pages, full security and device preferences |
| Local profiles | Creation, master password change, lock, timeout, wrong password rejection, SDK unlock, damaged data rejection, stale writer rejection, switch, add and forget | Server password updates, biometrics, recovery and concurrent remote sessions |
| Session PIN | Enroll, change, auto-submit, manual submission, switch to password, disable, end session on the fifth failure | PIN before first unlock, remote accounts and policies |
| Isolated V2 account | Two-step registration, fixed hint request, password login, synthetic device verification, code replacement, Authenticator, eight personal types, folder edits, full sync, revision polling, invalid snapshots, interrupted requests, session expiry, lock and sign-in | Email delivery, external providers, SSO, production MFA and enrollment, device keys, push and Desktop scheduling |
| Test teams | Encrypted shared folders, multiple assignments, confirmed transfer, My items, ownership policy, vault filters and loss of access | Other members, invitations, delegated access, organization archives and other policies |
| Text Send | Create, hide, search, edit, disable, delete, limits, expiry, local link and anonymous SDK recipient | Authenticated recipients, files, external links and delivery |
| Data exchange | Source search, verified partial export, staged restore of five personal types, CSV logins and notes, imports to a test account or team | Full-fidelity backups, multi-collection imports, other formats, IPC and OS integrations |
| Keyboard | Search focus, Escape, settings, generator, note creation, lock and saved login copy actions including a synthetic team code | GTK focus and shortcut verification, system-wide shortcuts |

For the offline and switch X11 scenarios the test harness enables
`NONA_BITWARDEN_TEST_PROFILE_TRACE=1` in the isolated fixture directory.
Only four fixed profile creation markers are accepted. They distinguish SDK
initialization, successful initialization, committed storage and failure.
No account identifier, field contents, filenames or SDK error text are logged
by this trace. After a save the driver must still observe an enabled
**Lock vault** control through AT-SPI.

At 300 seconds a missing save is recorded. Only a still-initializing SDK
that used at least one CPU second during the last minute gets a single
continuation, bounded by 600 seconds from submission. The overall offline
suite still has 3,300 seconds, including startup and both application runs.
A reported error, stalled process, missed storage deadline or incomplete
GTK transition fails the check.

On Linux the profile test also exercises actual files, symlink rejection and
reopening in a fresh Angular instance. GTK acceptance requires the offline X11 job
to create, configure PIN unlock, lock, reopen with PIN, lock again and
reopen the same file with its password in a second ELF process,
then export, restore, switch profiles and change the second test
profile's master password. The driver checks that the PIN is gone and
only the new password unlocks the saved note.

Each loopback X11 job distinguishes the selected server's registration receipt,
the password prelogin step, the first device challenge and the visible GTK
verification field. The loopback fixtures record only fixed stage names in
`<suite>-signup-A.log` and `<suite>-signup-B.log`. Changing the registration alias discards
the first request. The driver expects a second request on B and none on A.
Rejection, expiry, missing or reordered stages fail the scenario.

The test server enforces a 300-second registration ticket starting at issue
and a 120-second device challenge. The driver allows up to 300 seconds from
submission to observe acceptance and up to 300 seconds from acceptance to
observe the challenge. Once issued, GTK has 50 seconds to present the field.
No request is replayed. Each loopback job has a separate limit of 3,300 seconds.

The remote job tests server registration, a personal note, a hidden
Send, a team, a shared folder and an organization note. It checks the
current device, locks and signs in again. It then checks cancellation
and confirmed removal of a past device entry, reopens the dialog and
verifies both notes and the Send. It also imports a CSV
note to the team and checks the owner and text across another login.
It also joins a second team as a member, adds a note to **My items**,
locks and checks the same filtered view after signing in again.
It copies a synthetic link inside Xvfb, locks the owner, pastes the link into
the masked recipient form and clears the private clipboard. It checks the
hidden state, revealed fixture text and selected registration environment.

The switch job registers a separate account, signs in through both challenges,
creates and syncs a personal note, then locks the account. It creates a local
profile using the same SDK and storage checks as the offline job. It switches
away during device verification and Authenticator, verifies that no vault
controls are exposed, and unlocks the selected local profile. The driver
checks the file permissions and each process must close normally with exit 0.
The Windows memory test injects synthetic CSV and backup file sources. It provides
no evidence for Linux filesystem operations or actual GTK input.

The underlying compat platform exposes a limited in-process event target and
logical tree for native controls. The app uses the native renderer factory
and Angular's zoneless scheduler. The entry requests `nona:gui`. The SDK
uses the runtime's `crypto.getRandomValues` and text codecs. File storage
uses Nona's `node:fs` host API. No browser bootstrap, external CLI, system
credential store, telemetry or production server is configured.
