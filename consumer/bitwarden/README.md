# Desktop vault port

This is an experimental, independently developed Angular consumer for the Nona
renderer. It uses a synthetic, disposable session. Enter test values only. All
changes are lost on close, session timeout or **End session**.

## Build

Use Node 22.22.3 with npm and Git. Run from the compat repository root. The
pinned client uses Angular 21.2.20. This port compiles its selected sources
with the compat row for Angular 21.2.27, TypeScript 5.9.3 and RxJS 7.8.2.

```sh
git init out/upstream
git -C out/upstream fetch --depth=1 https://github.com/bitwarden/clients.git 6fdd01bf2bdcee11012e77942ebdff66062b3296
git -C out/upstream checkout --detach FETCH_HEAD
node consumer/bitwarden/inventory.mjs out/upstream > out/desktop-inventory.json
npm ci --prefix matrix/21 --ignore-scripts
npm run build:bitwarden -- out/upstream
npm run test:bitwarden
```

On Ubuntu 24.04 x86-64 with GTK 4.14+, curl, tar and file, use the ELF option.

```sh
npm run build:bitwarden -- out/upstream --elf
./out/bitwarden/desktop
```

The build installs a fresh local package archive with the row's lockfile.
It reads an explicit set of source files from Git objects at the pinned commit.
The generated consumer, source map of upstream paths (`upstream.json`),
consumer lockfile, notices and bundles are under `out/bitwarden`.
A separate test entry opens the same component with a controlled GUI adapter.
The GTK job uses the production entry and observes live controls through
AT-SPI with X11 input. A successful logical test covers only the adapter.

## Source boundaries

[Bitwarden clients at the pinned revision](https://github.com/bitwarden/clients/tree/6fdd01bf2bdcee11012e77942ebdff66062b3296)
provides the actual page, card content and item group components, vault
remount directive, cipher enumeration, filter predicates, pluralization,
ellipsis and card formatting pipes, custom field types and link IDs, generator alphabets and limits, and
Desktop settings search. The adapter supplies an individual-vault view
with numeric cipher types and the settings search entry interface.
The preview implements its own session state, editor, generator sampling,
layout and event handlers. It has no login or connection to a personal vault.

Two type-only declarations in `sdk-types.d.ts` describe the numeric return
types in the field enums. The preview does not load or emulate the SDK.

The selected upstream source is under GPLv3. The build includes the upstream
license notices and the licenses of Angular, RxJS and tslib. The native artifact workflow includes the corresponding
source alongside the binary. This consumer excludes the separately licensed
directory and uses its own layout and window title. Bitwarden is a trademark
of its respective owner.

## Coverage

The separate SDK probe uses the official JavaScript fallback from
[@bitwarden/sdk-internal](https://github.com/bitwarden/sdk-internal/tree/e5d44db24d3a9f49ada86a60b374036a38903b76).
It checks the SHA-512 from the clients lockfile, creates a profile and client,
generates a disposable test password, prints only status markers and frees
the handles. This exercises no account or network service. The Node control
exposes only Web Crypto randomness, text codecs and a logger to the SDK.
Run the last two commands on Linux x86-64.

```sh
mkdir -p out
curl -fsSL -o out/sdk.tgz https://registry.npmjs.org/@bitwarden/sdk-internal/-/sdk-internal-0.2.0-main.1389.tgz
node consumer/bitwarden/sdk/build.mjs
bash ci/build-elf.sh sdk-probe
docker run --rm --network none -v "$PWD/out/sdk-probe/probe:/probe:ro" ubuntu:24.04 /probe
```

The probe is independent of the GUI. Only a completed ELF run verifies SDK
compatibility with Nona. No SDK binary is distributed by this job.

The static inventory lists 47 Desktop components and 79 route entries,
including wrapper, outlet and settings declarations. These counts are a
baseline for porting, separate from the executable checks.

| Area | Exercised in the logical AOT test | Remaining |
| --- | --- | --- |
| Individual vault | Sample session, scoped list, sorting, Cyrillic search, paging, favorites, folder creation and paging, archive, trash, restore, permanent delete, bulk selection, move, trash and restore, last five changes to passwords and hidden fields | Full-text search, attachments, encrypted persistence |
| Items | Creation and filtering of all eight types, login edit and cancellation, note editing, card display, text, hidden, Boolean and linked custom fields | Full validation and field parity, SSH agent, passkeys, TOTP, reprompt |
| Generator | Password options, masking, apply, fail closed without randomness | Passphrases, usernames, policies and history |
| Settings | Desktop search, validation and page size | Full security and device preferences |
| Authentication | Disposable test input only | Accounts, login, SSO, MFA, secure key storage, unlock, recovery, registration |
| Connected functionality | Pending | Sync, organizations, collections, Send, import/export, IPC and OS integrations |

The underlying compat platform exposes a limited in-process event target and
logical tree for native controls. The app uses the native renderer factory
and Angular's zoneless scheduler. The runtime entry requests `nona:gui` and
the generator requests `node:crypto` from Nona. No browser bootstrapping,
external CLI, credential store, telemetry or server is used by the preview.
