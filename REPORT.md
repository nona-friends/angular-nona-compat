# Verification

## v0.3.0 release checks

The [one-version release request](.github/workflows/request-angular-0.3.0.yml)
accepts a branch creation by the owner at the reviewed merge of PR 21.
It checks the five push workflows on main before creating the tag, then
dispatches the full release workflow on that tag. It has no checkout and
never moves a tag. Direct pushes of the release tag also run the release
workflow. Both paths require the v0.3.0 tag to resolve to the merge
commit of PR 21 before publishing.

The [external consumer workflow](.github/workflows/consumer.yml) runs
the core-only project before installing Angular Forms. Each major then
builds the [forms example](consumer/forms) with its matching dependencies,
reinstalls offline, and exercises the Angular application in a test window.
The Angular 18 row also builds a separate ELF. The GTK driver exercises
real input, Enter, blur, a checkbox, disabled state, reset and window close
in a clean Ubuntu container on X11 under Xvfb.

Use the published `test-report.json` and `build-manifest.json` for the
release commit, run, framework versions and binaries. The release
validator compares 28 package files with the checkout and checks the
forms executable and its receipts before publication. The forms ELF is
a workflow artifact. The native evidence archive includes its checksum,
system library report and log under `forms/`. Each `forms-row-<major>/`
includes the tested bundle hashes, the core-only `workspace-lock.json`
and the Forms `package-lock.json`. The validator checks those receipts
against the release commit, compiler row and package integrity. It
compares both bundle hashes with the JavaScript files in the workflow
artifacts. Those JavaScript files stay out of the evidence archive. The ticket desk
executables are separate release assets. No forms GTK result is implied
for Angular 19–22 or Wayland. The sections below describe earlier runs.

## v0.2.0 release checks

The release candidate reuses the five compiler rows below. The versioned
package now includes the typed controls, workspace builder and the
enhanced native renderer. The independent ticket workspace installed a
fresh archive, repeated the install offline and compiled its Angular
18.2.14 template on Windows with no platform-browser input. The package
SHA-512 matched its lockfile. The separate Taiga 4.76.0 logical test
linked 49 libraries, including platform-browser, and passed selection,
save, reopening and cleanup. The tests used Node 22.22.3 for the build.

The release validator checks all 27 package entries against the checkout,
the tag version, the archive integrity recorded by each installed workspace
and the hashes of the two accepted ELF files. Its corruption tests use
synthetic receipts. They do not establish native execution.

Use the published `test-report.json` and `build-manifest.json` to find the
exact release commit and GitHub Actions run. That run must pass the AOT
and GTK matrices for 18–22, both workspace sizes, the independent consumer
and the Taiga UI job. `native-evidence.tar.gz` contains the workspace
observations, external consumer results and the Angular 21 command probe
logs. Native window tests use X11 under Xvfb. No Wayland run is claimed.

The sections below record earlier development runs. Their results and
hashes apply only to the revisions named in each section.

## Desktop vault on GTK

### Published package and Desktop checks

[Release v0.2.0](https://github.com/nona-friends/angular-nona-compat/releases/tag/v0.2.0)
passed [its tag workflow](https://github.com/nona-friends/angular-nona-compat/actions/runs/52088162476)
on `e1230562974d2396e98dd84a5c266d8b42da487a`. The Desktop workflow checks
the downloaded archive's SHA-256 before npm installation and then checks
the lockfile integrity. The separate forms test still uses a source pack.
Desktop has its own build and verification. The package release covers
the shared library and its independent examples.

The device action now occupies its own full-width row. The driver requires
a visible click target after the list refresh. The generator history and
connection confirmation have logical Angular tests and native X11 scenarios.
The static coverage map links partial equivalents for 44 of 47 Desktop
components and 44 of 79 route entries. This includes the header, layout and
three passkey warning views for fixed sample requests. Passkey creation
and assertion remain missing. The connection test uses an in-process
requester. External native messaging remains unimplemented. These changes
require a fresh Desktop run before counting any new native result.

### Desktop execution on d761d6b

[Run 52158339676](https://github.com/nona-friends/angular-nona-compat/actions/runs/52158339676)
built the installed Angular 21.2.27 consumer without platform-browser and
published the [ELF, source and checksums](https://github.com/nona-friends/angular-nona-compat/actions/runs/52158339676/artifacts/18006943043).
All three X11 jobs used ELF SHA-256
`a9c25d1bbcc3695fb41c951c8e1c5117d2c59435c6a81c0dd21a61725962e388`.
The SDK, transport and four GTK forms passed. One of 25 checks failed.

| X11 session | Observed result |
| --- | --- |
| [Sample](https://github.com/nona-friends/angular-nona-compat/actions/runs/52158339676/job/161383022847) | Passed the connection heading and both choices, passkey warnings, generator history, Cyrillic search, locale change and SSH approval. Exit 0. |
| [Offline](https://github.com/nona-friends/angular-nona-compat/actions/runs/52158339676/job/161383022776) | Passed both launches, encrypted export and restore, profile switching and password change. The two saves took 420.6 and 266.0 seconds. Both exits were 0. |
| [Loopback](https://github.com/nona-friends/angular-nona-compat/actions/runs/52158339676/job/161383022755) | Registration, both challenges, device removal, shared records, import, My items and Send passed. Creating the local switch target timed out while waiting for Lock vault after 300 seconds. |

The combined loopback driver had spent 2,828 of 3,300 seconds before creating
the local profile. [The previous run](https://github.com/nona-friends/angular-nona-compat/actions/runs/52119930134/job/161308120426)
completed both interruption checks. Its [offline job](https://github.com/nona-friends/angular-nona-compat/actions/runs/52119930134/job/161308120389)
exceeded the 600-second profile bound and its [sample job](https://github.com/nona-friends/angular-nona-compat/actions/runs/52119930134/job/161308120430)
missed the connection heading. These runs remain separate results.

The new switch job uses the same ELF in an independent X11 session. It
registers on fresh fixtures, writes a note, syncs and locks before creating
the local profile. It uses the offline save and readiness checks and still
requires both challenge interruptions and a real local unlock. Each server
job has 3,300 seconds. Registration and challenge lifetimes are unchanged.

### Offline GTK and two incomplete scenarios on ad002c1

[The build](https://github.com/nona-friends/angular-nona-compat/actions/runs/52110567515/job/161155128265) verified the published v0.2.0
package and compiled the [Desktop ELF with corresponding source](https://github.com/nona-friends/angular-nona-compat/actions/runs/52110567515/artifacts/17989619643).
The executable SHA-256 is
`2c4aa6059f6689455dda34bf261525ce6bdcb68ae1b7b5332e3f051d871f7890`.
The AOT and SDK checks included encrypted local generator history, the
in-process connection request and both SSH restoration paths. This build
predates the passkey warning views and the registration stage receipts.

| GTK session | Result |
| --- | --- |
| [Offline](https://github.com/nona-friends/angular-nona-compat/actions/runs/52110567515/job/161244666953) | Passed. Both processes exited with status 0 after PIN unlock, restart, CSV import, encrypted export and restore, switching profiles and changing the local master password. |
| [Sample](https://github.com/nona-friends/angular-nona-compat/actions/runs/52110567515/job/161244666894) | Failed while waiting for the exact accessible connection heading. No native confirmation or generator history result on this build. |
| [Loopback](https://github.com/nona-friends/angular-nona-compat/actions/runs/52110567515/job/161244666839) | Timed out waiting for the verification code field. Server acceptance was unknown. The device removal check did not run. |

The two saves completed after 288.6 and 296.9 seconds. The driver saw the
enabled lock control about 11 seconds later in each case. Both writes
finished within the initial deadline. The extra initialization allowance
was not used. This does not establish the cause of earlier timeouts.

The updated connection test checks the exact English and Russian text
and heading name before ELF compilation. The driver separately checks
the visible launch control, both choices and the exact English heading.
The build removes indentation around the projected heading. The earlier
log alone cannot establish whether indentation caused the failure.

### Installed v0.2.0 consumer on a53295d

[The client build](https://github.com/nona-friends/angular-nona-compat/actions/runs/52093046505/job/161076081929)
verified the published archive, passed the AOT scenarios including offline
and loopback SSH export and restore, then compiled the
[Desktop ELF with corresponding source](https://github.com/nona-friends/angular-nona-compat/actions/runs/52093046505/artifacts/17972369875).
The executable SHA-256 is
`2057737a666c0241d0e3408fc00c38abb975657a8a6c95cfa0a6398f94f3f51a`.
The standalone transport, SDK and four-form GTK jobs also passed.
[The sample X11 session](https://github.com/nona-friends/angular-nona-compat/actions/runs/52093046505/job/161107757687)
used that executable, passed and exited with status 0.

[The isolated server X11 session](https://github.com/nona-friends/angular-nona-compat/actions/runs/52093046505/job/161107757657)
timed out waiting for the verification field 300 seconds after **Register
and sign in**. The log did not establish whether registration succeeded.
This run never reached device removal. The full-width action still needs
native verification.

[The offline X11 run](https://github.com/nona-friends/angular-nona-compat/actions/runs/52093046505/job/161107757664)
timed out 300 seconds after clicking **Create profile**. It never confirmed
an enabled **Lock vault** action. The log did not identify whether creation
finished. Keep this failure distinct from the successful earlier run below.
The next driver records fixed initialization and storage markers independently
of GTK readiness and tests the deadline policy. See the
[offline scenario](consumer/bitwarden/README.md#coverage).

### GTK results with the SDK on 2249d57

[Run 52010735607](https://github.com/nona-friends/angular-nona-compat/actions/runs/52010735607)
built the [Desktop artifact with corresponding source](https://github.com/nona-friends/angular-nona-compat/actions/runs/52010735607/artifacts/17947025273)
and checked the same ELF on Ubuntu 24.04 with GTK 4.14.5 and X11 under Xvfb.
The executable SHA-256 was
`00a8f26645efe5030734502a83f747d3d8e44089dd84b40fdd04584444025d12`.
The run failed in the remote suite.

| GTK session | Result |
| --- | --- |
| [Sample](https://github.com/nona-friends/angular-nona-compat/actions/runs/52010735607/job/160896059940) | Passed, including synthetic SSH request decisions and normal shutdown. |
| [Offline](https://github.com/nona-friends/angular-nona-compat/actions/runs/52010735607/job/160896059963) | Passed, including timeout validation, two profiles, reopening and normal shutdown. |
| [Isolated servers](https://github.com/nona-friends/angular-nona-compat/actions/runs/52010735607/job/160896059981) | Verified team and shared folder creation, a team note and two sign-in challenges. The driver found the enabled removal action after refresh but timed out looking for its clickable centre. Later actions remain unverified. |

The earlier [Desktop job on 284c9b0](https://github.com/nona-friends/angular-nona-compat/actions/runs/51993398402/job/160757935580)
built and started ELF `5cfff0636fbdcc06e99010ab2138f5c34d95eb51b76bc4e449a255f34836695d`.
It failed while checking that an invalid timeout disabled Save.
The later offline pass used the revised sensitivity check.

### Earlier checks for SSH keys and focus on entry

On Windows the installed Angular 21.2.27 consumer compiled both Desktop
entry points with six linked libraries and no runtime platform-browser.
The [approval test](consumer/bitwarden/ssh-approval.test.mjs) created a
synthetic Ed25519 pair with the pinned SDK. It exercised the pinned
Desktop approval template, English and Russian text, the forwarding
warning, Deny as the default focus, Escape, explicit authorization and
late actions after replacement, session end and window teardown.
Neither form submission without a click nor an old callback approved
a new request. The fixture only returns a boolean. It cannot sign.

The [profile](consumer/bitwarden/profile.test.mjs) and
[loopback](consumer/bitwarden/server.test.mjs) checks took `--ssh`.
They compared the SDK fingerprint against the public blob, checked
cancellation and replacement, and compared a private-key digest across
unlock and V2 sign-in. The in-memory profile and the fixture requests
were checked for plaintext markers. No real account or SSH agent was
involved. The inventory now has partial equivalents for 38 of 47
Desktop components, 41 of 79 routes and 13 of 19 external targets.
Live SSH integration, Linux profile files and X11 input for this
change remain unverified.

### Earlier SDK and form checks

At `284c9b0` the [standalone SDK ELF](https://github.com/nona-friends/angular-nona-compat/actions/runs/51993398402/job/160757935591)
ran in isolated Ubuntu and exited 0. Its SHA-256 was
`0d4af83dde242a30e60791a5e4554fe7bb9f220097bda648826e5e812319fb78`.
The compiler took 1073.06 seconds. [The form job](https://github.com/nona-friends/angular-nona-compat/actions/runs/51993398402/job/160757935343)
passed the logical tests and failed on X11 while checking that the
button for continuing sign-in was disabled. Nona 0.38 sets sensitivity
on the [clipping wrapper](https://github.com/nona-friends/nona/blob/3a785121c27273241c9b92d2efe42c8dbde96958/src/runtime/gui-input.ts#L1610).
[GTK 4.14.5](https://github.com/GNOME/gtk/blob/4.14.5/gtk/a11y/gtkatspicontext.c#L205-L212)
exposes the local state of each accessible. The driver now follows the
parent chain and retries detached controls. Seven driver tests passed
locally. The failed job remains separate from the pending rerun.

### First SDK-backed Desktop ELF

[Job 160673613595](https://github.com/nona-friends/angular-nona-compat/actions/runs/51967205942/job/160673613595)
built and launched Desktop with the SDK on PR head
`ddf911c1197097ec9d4ad9c11b9f35694cede45f`, checkout
`db81fa314feee332edd255c95459ff92717bdfb4`. The job **failed** during the
first X11 scenario. The uninstrumented Nona 0.38.0 source compiler on
Node 26.9.0 exited 0 after 974.30 seconds with 11369820 KiB peak RSS.

| File | SHA-256 |
| --- | --- |
| AOT input, 33030409 bytes | `87aea7792d073c813ce9f03b3dcafe9a876644b08213fba368959eff2e6e35c9` |
| Desktop ELF | `1ed6f78b44f4578b48fab4e193ee5993e9f8d8ace771929e3f14b61dabcd3562` |
| [Evidence ZIP](https://github.com/nona-friends/angular-nona-compat/actions/runs/51967205942/artifacts/17928444845) | `ab21251a23bc93be4d06edf67648e23b4e504ba3481c1c099a30e932a7d1b57a` |

The downloaded ZIP matched the reported hash. The runtime container
computed the same ELF hash as the compiler job. It ran Ubuntu 24.04
x86-64 with GTK 4.14.5, Xvfb and AT-SPI. The driver checked the absence of
Node, npm, Electron and common browsers. The ZIP includes `libraries.txt`
from `ldd`, including libgtk-4.so.1, libglib-2.0.so.0 and libgdk_pixbuf-2.0.so.0.
The executable itself was not uploaded by this failed job.

GTK exposed a protected password control. The driver found a Cyrillic
result, saved and located a sample note, created a synthetic profile,
saved and located a private note, imported CSV and found the imported
record with indexed search. The old driver's text allowlist rejected
`Search settings` before it could check the result. The driver exited
1 and cleanup interrupted the ELF with status 143. There was a ready
marker only. This run proves neither normal shutdown nor PIN, reopening,
export, server access or Wayland support. The new driver checks the
field lists before compilation and runs three X11 suites independently.

### Earlier sample without the SDK

The initial sample session on [head 314bc57](https://github.com/nona-friends/angular-nona-compat/commit/314bc57a61bc20ee19d5bf4ec01c48827a63a905)
passed [job 160592084685](https://github.com/nona-friends/angular-nona-compat/actions/runs/51941241598/job/160592084685)
on the PR merge commit `f0df40e005405eb4cfcddb57da2af4436f3e3f00`.
The job used bitwarden/clients `6fdd01bf2bdcee11012e77942ebdff66062b3296`,
Node 22.22.3 at build time, Angular AOT 21.2.27 and Nona 0.38.0.
The Linux x86-64 ELF ran in Ubuntu 24.04 with GTK 4.14.5 on X11/Xvfb.
The runtime container checked for the absence of Node, npm, Electron
and common browsers. AT-SPI observed a password control, Cyrillic filtering,
creation and rediscovery of a note and the return to the start screen.
Closing the window produced the teardown marker and exit code 0.

The downloaded [binary and source archive](https://github.com/nona-friends/angular-nona-compat/actions/runs/51941241598/artifacts/17911283446)
matched the following SHA-256 values. The
[evidence archive](https://github.com/nona-friends/angular-nona-compat/actions/runs/51941241598/artifacts/17911995796)
contains the library list, package versions and runtime receipts.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| desktop | 35074048 | `5d0f363fa74637f53798ea6cb47ba45a217a947eba263fea6e838b7b7653d212` |
| desktop-vault-ubuntu-x64.zip | 8103793 | `6f2639db3ba80e956cd5b23836f251a14ddda1602ae6adac9cd16b2c9fdbceb6` |

Extract the archive, run `sha256sum -c SHA256SUMS`, restore execute
permission with `chmod +x desktop` and run `./desktop` in a graphical session.
Use synthetic data only. This artifact predates the SDK, encrypted profiles,
indexed search, CSV import and keyboard changes. Those features need their
own Linux receipts. This run provides no Wayland evidence.

## Desktop SDK compilation

The [SDK job at 5844183](https://github.com/nona-friends/angular-nona-compat/actions/runs/51942489657/job/160595976269)
passed the Node check through client creation, generation and cleanup.
The published Nona 0.38.0 CLI hit the 900 second limit while building
the standalone SDK probe on Linux. The exit code was 124. The log
does not identify a compiler phase. No SDK executable was tested.
The [other job in that run](https://github.com/nona-friends/angular-nona-compat/actions/runs/51942489657/job/160595975955)
exercised an earlier GTK sample without the SDK.

At [ac712d4](https://github.com/nona-friends/angular-nona-compat/actions/runs/51944948335)
the Ubuntu Node control passed the Desktop AOT tests, SDK encryption of all
eight item types, private profile file and process-independent profile
listing, unlock, encrypted JSON export, lock during save and damaged data
rejection. The [evidence archive](https://github.com/nona-friends/angular-nona-compat/actions/runs/51944948335/artifacts/17921214940)
has SHA-256 `fa4d6bcd28925d29c0d8763539275a52761a8edf42e7ca613f9812120705ca01`
according to the upload step. It contains test records. Both the standalone
SDK and Desktop compile commands hit 900 seconds and returned 124.
No executable was verified in this run.

The revised probe passed its eight ordered status checks in the Node
22.22.3 VM on Windows. The input produced by
`node consumer/bitwarden/sdk/build.mjs out/sdk-source/sdk.tgz` measured
31827546 bytes with SHA-256
`93b86aaf6da308d4c077690c7e27aaa4b54213f12fe1e835603898fde2711a22`.
The build and control exited 0. This eight-marker version still needs
Linux receipts. The hosted job now compares the entire ELF output
to the control log and records the container exit separately.

The earlier **five-marker SDK probe passed as a Linux ELF** in
[job 160673613852](https://github.com/nona-friends/angular-nona-compat/actions/runs/51967205942/job/160673613852)
on PR head `ddf911c1197097ec9d4ad9c11b9f35694cede45f`. The Nona 0.38.0
source compiler running on Node 26.9.0 took 870.38 seconds and reached
10414788 KiB peak RSS. The same input hash had timed out with the
published CLI. The statically linked x86-64 ELF ran in Ubuntu 24.04 with
networking disabled and neither Node nor npm installed. It initialized
the SDK, created a client, refreshed memory views after growth, generated
a password of the requested length and closed. See the
[hashes and scope](consumer/bitwarden/sdk/COMPILER.md#first-successful-linux-sdk-probe).
This run did not exercise a profile, network session or GUI.

On Windows the Nona 0.38.0 source compiler and its instrumented copy
produced identical x86-64 ELF files for a small script and for an
independent Angular 21.2.27 AOT application. Both compiler runs exited
with status 0 on each input. The traces reached linking. These
cross-compilation checks did not execute the files or include the SDK.
See the [reproducer and input hashes](consumer/bitwarden/sdk/COMPILER.md).

## Native clipboard and Desktop actions

The Windows installed-package controls used Angular 18.2.14, 19.2.25,
20.3.36, 21.2.27 and 22.3.3 with the logical GUI test adapter.
Each `npm run test:consumer -- <major>` passed the native provider
tests in two separate Angular application contexts. The adapter recorded
synthetic writes in memory. The tests covered malformed UTF-16, NUL,
the size limit, missing window support and teardown. The Angular 21
renderer tests and both Desktop AOT builds also exited 0.

`npm run test:bitwarden` passed field selection on eight sample item
types, quick actions, session consent, the sharing row layout and stale
callbacks. A focused SDK profile test covered wrong password, cancellation,
the pinned username and password protection flags, successful verification
and locking with a pending action. A loopback test reproduced a stale
selection after a lost write reply. The regression passed after the fix.
Copying stays blocked until a full sync restores a confirmed snapshot.
See the [field tests](consumer/bitwarden/copy.test.mjs) and
[server test](consumer/bitwarden/server.test.mjs).

These tests do not use the Windows system clipboard. The private X11
drivers check UTF-8 bytes in the independent application and a synthetic
username in Desktop. Their Linux results are pending. Nona 0.38 does
not expose the selection check needed for conditional auto-clear.

The same five installed-package configurations passed 100 cycles of
registering and removing a shortcut. A retained callback had no effect
after removal, replacement or close. The Angular 21 Desktop control
verified Ctrl+U and Ctrl+P on a saved login with unsaved changes, first
use, cancellation and release during generation and navigation. The
focused local profile test required password confirmation before the
shortcut became available. The separate `npm run test:server -- --team-code`
check used an isolated V2 session, encrypted organization login and
one synthetic snapshot with a team TOTP grant. Both the picker and
Ctrl+T copied a six-digit SDK code. The next sync removed the binding.
Invoking a retired callback did not record a new clipboard write.
The X11 driver also specifies a Ctrl+U test with a synthetic name edit.

One earlier control retained the login editor after Cancel. A weak
reference released only after an explicit read of the parent's lazy
view query. Reading that query before the screen guard now lets Angular
observe the editor's removal. The focused probe and
`npm run test:bitwarden` both observed the instance become unreachable
without a manual query refresh. This is a Node 22.22.3 check with
`--expose-gc`. It gives no guarantee of memory erasure or native GC timing.
The Angular 18 Taiga UI regression also passed the settings selection,
save, reopen and teardown checks in the logical adapter.

## Standalone Angular command probe

Run `npm run test:consumer -- 21` with Node 22.22.3 and npm.
[The fixture](ci/prepare-commands.mjs) embeds the same compiled external
form used in the installed-package test. It runs Angular 21.2.27 with the
in-memory test window, without a VM, SDK, DOM, GTK or system clipboard.
It registers and removes a shortcut 100 times. A new shortcut sends
synthetic text to the form, checks one submission and one clipboard
write, then closes the window and exercises the retired callbacks.

On Ubuntu with Docker, run `bash ci/consumer-commands.sh` from the
repository root. The [external consumer job](.github/workflows/consumer.yml)
checks the expected marker and compares the Node and ELF logs. It
publishes input and binary checksums, both logs and exit status in
`angular-command-probe-receipts`. The Linux run is pending.

On Windows the source compiler from Nona 0.38.0 at
`3a785121c27273241c9b92d2efe42c8dbde96958` ran under Node 26.9.0.
It built both targets from `out/native-commands/probe.js` using
`node dist/cli.js build <input> -o <binary> --target <target>`.
The table records one build. Generated bundle paths can differ between
temporary consumer directories.

| Output | Bytes | SHA-256 | Observation |
| --- | ---: | --- | --- |
| Angular 21.2.27 submit.js | 773287 | `55ae58dfc11c0f80dc0f1bb595302a8f88b5e3647ad077ba86356b5bc835665a` | Installed AOT build |
| probe.js | 774793 | `77bfc1453e714f94e77a238b011891c9d1e88d6ac8a94adbd09549839f38cac6` | Node control exited 0 |
| win32-x64 PE | 29006848 | `d0d9a2fe7f6eeb40b369de623413b755050afc12bfdfb5a5b6fc5b75e96e5153` | Native process exited 0 with the expected marker |
| linux-x64 ELF | 28479488 | `74665d598f8735c9330a94d471d622bc4f6343fcfea76323e298a75b334d4b52` | Cross-build and x86-64 header verified only |

## Standalone Desktop HTTP transport

On Windows the unmodified Nona 0.38.0 source compiler at
`3a785121c27273241c9b92d2efe42c8dbde96958`, hosted by Node 26.9.0,
compiled the [earlier transport input](https://github.com/nona-friends/angular-nona-compat/blob/7ff43a06e5f4f8ce75eac404ec08b0bb56e3ab1a/consumer/bitwarden/sdk/transport-probe.js)
with the same HTTP adapter as Desktop at that revision.
The Node 22.22.3 control and the native Windows executable each returned
0. The external Python fixture accepted the expected eight markers,
three loopback requests (configuration, challenge, one reply) and clean
teardown. The probe includes UTF-8 views, a rejected malformed sequence,
Blob streams and cancellation before a request. No SDK login or Angular
component runs in this check.

| Cross-build output | SHA-256 | Execution |
| --- | --- | --- |
| Windows x86-64 PE | `5e1ddf7e48f1c3f222b7b395edfae9dbe679038dd8c11323d1d9f139fa38824d` | Windows exit 0 |
| Linux x86-64 ELF | `fbd39d52a9606c85e39265681aac6921beb14463d234592bca13ed4547ef641b` | Header checked on Windows, Linux run pending |

With [device verification](consumer/bitwarden/sdk/transport-probe.js)
added, the Node control and native Windows executable passed ten markers
and seven exact loopback requests. The additional four requests exercise
an initial grant, one anonymous resend, the replacement device code and
an Authenticator reply. Duplicate and stale resends issued no requests.
The process and the fixture exited successfully. This probe has no SDK or UI.

| Windows build or input | SHA-256 | Check |
| --- | --- | --- |
| Entry module | `5dd9d22892239c940c7495278b2888d8dcc242f541d63b95ffd741784e55891b` | Node 22.22.3 exit 0 |
| HTTP module | `48041b240169ede899fa8ab7fe761f60b1899978977efd4553b9fac03cf0033c` | Same file in both builds |
| Windows x86-64 PE | `835889870b3fe1ff8567dcf5cc850f5a5ddd26346ca46ea8de245451962891a9` | Nona 0.38.0 exit 0 |
| Linux x86-64 ELF | `cef8c687c4f1e7f326a4f0253dd059d9c5ab3e94a3a1e3e2562bba984850d8fa` | Header only |

The [Ubuntu workflow](ci/bitwarden-transport.sh) independently uses the
published compiler, compares the Node and ELF logs and checks the absence
of Node in a network-isolated runtime container.

## Typed native components and local profile badges

The [renderer test](native.test.mjs) now commits a scene before opening
its window. This reproduced the loss of initial focus on Angular 21.
The fix checks focus eligibility in the final tree when the window opens
and only on newly mounted widgets thereafter. Tests on Angular 18–22
passed for pre-rendering, disabled controls, competing focus requests,
reordering and remounting a previously hidden branch.

The [installed consumer](consumer.test.mjs) imports NColumn, NRow, NText,
NButton and NInput directly. Its standalone template has no application
marker directive or schema override. NInput uses Angular's string model,
with the renderer directive confined to its internal entry. A separate
empty-state label displays the placeholder below that entry.

The following checks ran on Windows using Node and the controlled GUI.
Each row installed a package archive, repeated installation offline,
rebuilt an external template, exercised two-way Cyrillic editing and
rejected a numeric NInput value during AOT. Each checked disabled
controls, retained focus, text color and dimension resets, disposal and
stale events. These results describe the logical renderer.

| Angular | Strict AOT and installed controls | New X11 checks |
| --- | --- | --- |
| 18.2.14 | PASS | Pending |
| 19.2.25 | PASS | Pending counter |
| 20.3.36 | PASS | Pending counter |
| 21.2.27 | PASS | Pending counter and Desktop |
| 22.3.3 | PASS | Pending counter |

The [X11 consumer](ci/consumer-desktop.sh) on Angular 18 checks the
two input bounds before and after clearing, selection and caret around a
neighboring update, and the edit count across a programmatic write.
The [counter](ci/native-desktop.sh) exercises ten clicks and shutdown
on every major. The earlier native runs below predate these components.

The final layout gives each typed input a share of the row independently
of the empty-state hint. The width assertions passed on 20 and 21 in the
installed test and on 18, 19 and 22 in a targeted repeat with the new
package archive and their previously installed compiler dependencies.
The Taiga UI 4.76.0 consumer on Angular 18 also passed its logical test
of hints, alerts, selection, saving, reopening and cleanup. Its bundle
linked 49 libraries and includes platform-browser. The Desktop consumer
passes a separate runtime import prohibition for both bundles.

The [offline profile test](consumer/bitwarden/switcher.test.mjs) used the
installed Desktop build and two synthetic encrypted profiles in memory.
It checked the initials and foreground and background colors computed
from each alias, switching and locking, independent PIN budgets, removal
of a badge and retention of the associated profile file contents. No
remote images or real identities were used. At this checkpoint the inventory mapped
37 of 47 Desktop components, 41 of 79 routes and 13 of 19 external targets
to partial equivalents. The GTK badge scenario awaits hosted execution.

## Device history on the isolated server

The installed Angular 21.2.27 build linked six libraries for both entry
points without a runtime platform-browser import. The build took the
original Desktop dialog, compact Angular device list, response models,
sort functions and activity date helper from the pinned client.

The [Windows Node test](consumer/bitwarden/sessions.test.mjs) opened the
dialog after an SDK login. It checked English and Russian labels,
current-first ordering despite a reversed response, cancellation and
removing a past entry. HTTP 503, invalid dates, foreign, duplicate,
mismatched and unsupported rows left no stale history on screen. A manual
refresh recovered. Lock cancelled a pending lookup and a delayed reply
could not restore the view. HTTP 401 locked the account.

Five [loopback tests](ci/bitwarden-sessions.test.py) passed, including
the 32-entry bound and denial of removal for the current device. The
transport checks and the sample vault, search and CSV tests also passed.
The service allows one bearer at a time. Removing a fixture history
entry proves no real device revocation or trust operation.

DeviceManagementDialog has no separate route. The static inventory now
has partial equivalents for 36 of 47 Desktop components, 41 of 79 routes
and 13 of 19 external targets. The [GTK X11 scenario](ci/bitwarden_desktop_remote.py)
on the new build awaits hosted execution.

## Account switching during sign-in

The [challenge test](consumer/bitwarden/device-verification.test.mjs)
used the installed Angular 21.2.27 build in a Windows Node VM. It created
a local profile, locked it and completed a synthetic server registration.
Opening the account switcher cancelled the device resend and sign-in.
The menu blocked profile changes until the SDK sign-in closed.
Cancelling the switch retained the alias and required the password again.

During the new sign-in the device reply reached Authenticator. Switching
to the local profile discarded the entered code. The test observed two
initial token requests, one device reply, no Authenticator reply and no
requests for a server profile or sync. It replayed stale timers and
callbacks after unlocking the local profile. Normal chained login and
window close after submission passed separately. A separate locked
account test cancelled the switcher at the Authenticator step and
confirmed that the original alias stayed fixed and the password cleared.

These two header outlets bring the partial route count to 41 of 79.
The [X11 test](ci/bitwarden_desktop_remote.py) awaits hosted execution.

## Local change of master password

The installed Angular 21.2.27 consumer compiled the original Desktop
dialog, its template and the upstream cross-field validator. The
[local test](consumer/bitwarden/change-password.test.mjs) used a
synthetic offline profile in Windows memory. It rejected mismatched
input, a repeated password, a wrong current password, a cancelled
submission, a refused write and a competing version. The old password
still opened the profile after those failures. A successful SDK change
replaced only the wrapped user key, discarded the session PIN and locked
the vault. The prior password then failed and the replacement recovered
the saved note. The file-backed Linux case and both X11 scenarios are
pending. This test covers neither server password changes nor key rotation.

Static coverage now includes a partial change-password flow. Its
Desktop dialog wraps a native form. The forced reset and account
services from the routed web component are absent. The inventory counts
39 of 79 route entries, 35 of 47 Desktop components and 13 of 19 external
route targets with partial equivalents.

## Desktop My items

On Windows, the installed consumer compiled with Angular 21.2.27 and no
`platform-browser` in either bundle. The [AOT account test](consumer/bitwarden/my-items.test.mjs)
ran in Node with a disposable loopback server. The SDK opened both an
owner team and a confirmed user membership, evaluated the ownership
policy and decrypted the default and ordinary collections. A Cyrillic
query selected the new note. Assigning it to both collections, removing
the default assignment with consent and rejecting a return to that
collection passed. A separate personal note retained its ID through
confirmed transfer, trash and restore. Review found that the first
version blocked reading the note and rejected list actions because
their timestamps changed. The corrected test read the protected text,
updated the favorite, archived, trashed and restored the item and
removed its folder before transferring ownership.

The CSV test selected **My items** with explicit consent and verified
the private folder after a full sync. Replacing the default ID, dropping
the policy and removing the membership each locked the session. A fresh
login recovered both expected records after each synthetic fault.
The first login also rejected swapped collection types or IDs. Import
was disabled without an owner-managed folder. All five
[HTTP fixture tests](ci/bitwarden-my-items.test.py) passed. The
[X11 scenario](ci/bitwarden_desktop_remote.py) awaits hosted execution.
The static inventory now records partial equivalents for 38 of 79 routes,
34 of 47 Desktop components and 12 of 19 external targets.

## Desktop language

Angular 21.2.27 compiled the installed package with selected messages
from the two Desktop catalogs and the pinned translation service. The
[Windows AOT control](consumer/bitwarden/test.mjs) checked cancel, save,
the translated settings query `ЯЗЫК`, validation, filtering by type and
returning to the default English selection. The same Cyrillic vault
query matched the same record ID after the change.

The first [profile test](consumer/bitwarden/language.test.mjs) caught
an unnecessary rewrite of the encrypted profile when selecting Russian.
Window-only changes now skip the profile writer. The stored bytes stayed
identical through selection, lock, password unlock and return to English.
For a draft combining Russian with a different page size, a simulated
profile write failure left both settings unchanged. A separate small
Windows probe ran the pinned TypeScript translation service and the
embedded catalog loader on Node and in a Nona 0.38.0 executable. Both
matched all 47 labels per language and the Russian locale name. This
local probe did not include the Angular shell, GTK or the vault SDK.
The PIN and account switcher checks passed with the Angular AOT bundle.
The partial appearance implementation raises Desktop component coverage
to 34 of 47. Startup options remain missing. Route entries and external
targets remain at 37 of 79 and 12 of 19 partial, respectively.
The [X11 driver](ci/bitwarden-desktop.py) adds a round trip on the
sample list with the saved test note selected by search. Its GTK run
is pending. Language changes do not translate every screen.

## Two isolated environments

The Windows Angular 21.2.27 AOT [test](consumer/bitwarden/environment.test.mjs)
used two separate Python fixtures. Only B received account requests.
Registration, synchronization, locking and a request for a password hint
stayed on B. Switching back to A revealed its unused registration slot.
A late configuration reply from A could not replace B's signup policy.
The single-service registration control and combined device verification
and Authenticator test also passed. The picker is limited to login and
password hints. The inventory lists 37 of 79 route entries, 33 of 47
Desktop components and 12 of 19 external targets as partial.

The [transport control](ci/bitwarden-transport.py) checked eleven ordered
markers, seven requests to the primary service, one anonymous configuration
read on the alternate and normal teardown of both. The Node control and the
native Windows Nona 0.38.0 process exited successfully. This small probe
excludes Angular, GTK and the SDK. Linux execution and GTK input for the
new selector remain pending.

| Transport build | SHA-256 | Check |
| --- | --- | --- |
| Entry module | `42c7ac0b72e2c3ebafbec72eedba7be58e037faa84adc9103a542b24dbdcdc07` | Node exit 0 |
| HTTP module | `5d7dffc9c69e44bc57679a97078ed4f1796f64c185f1ee42291bd083f06e4d68` | Same source in both builds |
| Windows x86-64 PE | `b272fced77f1824ace82165089ce73259e2e8df9f8549631303cdc17a31bdbe0` | Native exit 0 |
| Linux x86-64 ELF | `371ae0f3234cb413a0bb55071d977d7d15110fdaf96b2120d07dba84bad58475` | Header only |

## Default settings page

The original [page registry](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/accounts/settings/settings-pages.ts)
and [navigation template](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/accounts/settings/settings-nav.component.html)
compiled through the installed package on Angular 21.2.27. The Windows
logical test opened Security first, checked the order of both pages and
searched for a timeout from General. Switching sections preserved changes
and Cancel discarded them. Reopening restored the initial page. The
additional All settings button exposes both sections in one window.
There is no Router, URL history or feature rollout service in this host.
The focused offline SDK test passed PIN setup, automatic submission,
replacement, removal, Unicode input, five rejected attempts, per-profile
isolation and switching accounts. The fresh settings draft disables PIN
changes when it contains other unsaved edits.

The new partial entry is the default redirect under `/settings`.
The inventory distinguishes that declaration from the layout, Security
and General. It now counts 35 of 79 route entries, 33 of 47 Desktop
components and 11 of 19 external targets as partial. The GTK checks for
the new default are pending.

## Desktop navigation and layout

The [list](consumer/bitwarden/src/vault.html) now projects actions through
the pinned Desktop header and side navigation HTML. The installed Angular
21.2.27 build compiled both templates with the [native components](consumer/bitwarden/src/desktop-nav.ts).
The Windows logical tests kept the same search field and filtered Cyrillic
result across hide and show, rejected events from retired buttons and
restored navigation on a new session. The offline SDK profile projected
its switcher. The isolated V2 registration test kept sync and lock active
with the sidebar closed and omitted the offline switcher. Copy, protected
labels, search, editor, settings and CSV regressions passed.

The inventory found partial equivalents for 34 of 79 route entries, 33
of 47 Desktop components and 11 of 19 external targets. The two new
components do not add routes. The sidebar omits the product tour and
avatar. The header title comes from the current session and list scope.

The [installed consumer](consumer.test.mjs) changed column width from
172 to 144 logical pixels on Angular 18.2.14, 19.2.25, 20.3.36, 21.2.27
and 22.3.3 on Windows. The [renderer test](native.test.mjs) covered width
resets and invalid values. The independent Angular 18 Taiga UI 4.76.0
selection, save, reopen and teardown check passed with its browser peer
present. Desktop excludes browser imports. All these runs used a test
window. The [X11 driver](ci/bitwarden-desktop.py) still needs a GTK run
to verify physical focus, clipping, search position and scroll recovery.

## Isolated Desktop forms

The [form-only build](consumer/bitwarden/README.md#checking-the-sign-in-and-export-forms)
used the installed Angular 21.2.27 consumer on Windows without installing
the SDK. Its [VM check](consumer/bitwarden/form.test.mjs) passed without
DOM, network or WebAssembly globals. It observed widget creation and
updates, rejected unmasked controls and visible code text, validated
the replacement and both submissions, then checked listener disposal.
The lockfile includes the Forms peer for npm. The runtime bundle check
reported `platform-browser: absent`.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| AOT input at 6c864f7 | 760673 | `dddd10d9886921da632dd2e02ccee1b6ce79e38c695009584e7923ca85ba64cb` |
| Linux x86-64 ELF at 6c864f7 | 36642816 | `1f556067642dd113c0e8a399f71b78ad1e7feeda2779f8f0cff02e6c585610a9` |
| AOT input with native layout widths | 761269 | `b20c1eaabf43f6c95475fc26413f98fad01e1f3a95f6d68275afcb69aa593aa2` |
| Linux x86-64 ELF with native layout widths | 36651008 | `3b3d68536d87408cfb60ba8f6c9914c8b7bb694867ee26688f90233be6f547cc` |
| AOT input including the export dialog | 785162 | `bbb307f75984b2c60b82d4d0c63ca8e13e8093b0225b78050431cde49d34f241` |
| Linux x86-64 ELF including the export dialog | 37007360 | `df50f811393d3b3e89dd657484bbea29a48fcca3673118ac8998f6909818a982` |
| Four-form AOT input including change password | 799142 | `504b659b94582899e32df9f63076f84f1cc9e63643953499c5ca3719b1f1cec5` |
| Four-form Windows test PE | 32182784 | `152a3ac9c7c76e215214fb1711a97d19b270fa06758be8786a3fdd76672bebc1` |
| Four-form Linux x86-64 ELF | 37208064 | `1b182f3ac84124a24261b14235644397b26e23ddaaece4bb9983d7a66bb96e1a` |

The fourth form opens after the export callback. The Node VM checked
that matching current and new passwords, unequal confirmation, short
Unicode values and a full GTK buffer all prevented submission. The
separate Nona Windows test also rejected matching and unconfirmed input,
submitted by Enter and observed removal of the three protected controls.
The SDK-free test uses a synthetic success callback. Both controls exited 0.

The same Nona 0.38.0 source compiler cross-built the ELF. Only the
header has been checked on Windows. A separate Windows check wrapped
the AOT input with the [test window](test-gui.mjs) in place of
`process.getBuiltinModule('nona:gui')`. The PE and its Node control
both passed validation, replacement, Enter, button submission, listener
cleanup and shutdown. This local wrapper is separate from the committed
GTK entry point. Linux GTK execution remains pending.

The three-form build adds the pinned Desktop export dialog and its
external footer button. The Node VM checked the Unicode limits, disabled
state, cancel, reopen and Enter. The separate Windows PE also executed
the cancellation, draft cleanup, reopening and submission sequence.
The host returned one synthetic receipt and wrote no file.

The [separate package consumer](consumer.test.mjs) installed the archive
and exercised external submit buttons on Angular 18.2.14, 19.2.25,
20.3.36, 21.2.27 and 22.3.3 on Windows. All five passed disabled Enter,
click cancellation, explicit submitter identity and changing the target
between two forms. The Angular 21 logical renderer also passed removal,
reordering, duplicates, cross-window rejection and replacement during a
click. These are AOT and logical event tests.

## Desktop export dialog

The [pinned TypeScript and HTML](https://github.com/bitwarden/clients/tree/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/tools/export)
compiled unchanged with the installed Angular 21.2.27 package. The
native form handles password-protected personal JSON only. Each new
dialog requires a profile password. File passwords use a separate
confirmation pair. Attachment handling and organization exports remain
outside this implementation.

The targeted Windows profile check first exposed one storage call after
revoking partial export consent while encryption was pending. Rechecking
consent and the dialog lifetime before writing brought that count to
zero. The test uses a deferred promise and an intercepted writer. A
simulated write error returned to the list and required a new profile
check. Cancellation, rejected mismatches and a real SDK export through the
external button passed. In a separate isolated V2 session Enter exported
personal records while a shared folder was selected. Reimport preserved
personal folder assignments without copying team records. These focused
tests used an in-memory file boundary and a test window. They provide
no new Linux file or GTK evidence.

## Desktop account checks on Windows

The original anonymous layout HTML and `AuthRoute` constants from the
clients pin compiled with Angular Common 21.2.27. Before the Forms change,
the installed lockfile contained neither Router nor platform-browser. The AOT tests exercised the
primary form, the fixed environment label, header account actions, the
secondary links and the locked hostname. Switching away cleared password
fields. A forced signup deadline closed the menu and invalidated its
pending ticket. A separate session deadline removed the unlocked vault
and returned through the timeout screen. Native heading checks await X11.

The installed Angular 21 CLI rejected a transitive runtime import of
`@angular/platform-browser/animations` under `--no-platform-browser`.
The previous bundle was unchanged byte for byte. Both Desktop entry
points linked the shared template in this mode and reported
`platform-browser: absent`. The check covers module imports and resolved
bundle inputs. The separate AOT tests exercise the app without browser
globals. A library can access a browser global without importing Angular's
browser package, so both checks are necessary.

The [new device route](consumer/bitwarden/src/device-verification.ts)
compiles the original Bitwarden HTML with Angular Reactive Forms 21.2.27.
This adds a platform-browser development dependency to satisfy npm.
Both application and test entry points still passed the strict bundle
check. The Windows AOT runs with the SDK and the loopback service passed
device verification alone, device followed by Authenticator, and teardown
between submitting a code and making the next request. They also exercised
invalid input, a mixed challenge, Back, a wrong code, an HTTP 503 on
resend, a successful replacement, stale callbacks, expiry and cancellation
during resend. No profile or sync request preceded successful verification.
Each successful login read the profile and synced exactly once.
The fixture passed ten device tests and the existing 30 HTTP tests.
A stale resend previously returned HTTP 200 after a second device began
sign-in. With the fixture-only device header, the regression observed
HTTP 400 and successfully completed the second attempt with its original code.
These results use synthetic accounts. GTK and Linux SDK execution remain open.

With Node 22.22.3, Angular 21.2.27 AOT and the installed compat package,
the logical GUI adapter exercised the official SDK JavaScript fallback
without WebAssembly, DOM or browser HTTP constructors in the application.
The [server test](consumer/bitwarden/server.test.mjs) ran against an
ephemeral Python loopback service. It passed V2 registration, password
login, all eight personal item types after signing in again, password
history, folder changes, archive and trash, cancellation during sync,
text Send operations and teardown. It also rejected the wrong password,
a changed account state and damaged or incomplete snapshots, and prevented
repeating a write after a lost response.

The background test invoked the registered five-minute callbacks in the
Angular 21.2.27 AOT client against the same kind of disposable server.
The client skipped an unchanged snapshot, ignored malformed revisions,
deferred a change while editing and applied a remote deletion and restore.
The search entry, query, second page and inactivity deadline survived
the relevant refreshes. A simulated one-millisecond revision change
triggered a read independently of the client clock. Lock aborted a
pending request. An old timer had no effect after a fresh sign-in.
Account deletion, HTTP 401 and a 403 with an interrupted body all locked
the client. `npm run test:server -- --background` exited 0. Five Python
tests checked the revision endpoint, including a stalled fixture clock,
failed writes, imports, Send, organization and collection changes.
No wall-clock endurance, push or live Bitwarden service was tested.

The AOT generator test applied a synthetic plus-address and catch-all
name through the login editor, checked extension of an existing tag,
rejected invalid inputs and verified cancellation and password isolation.
It exercised the pinned email calculator and SDK random number generator
without a mail service. The editor, search and CSV tests exited 0.

The text Send test started two AOT applications with separate SDK
clients, GUI adapters and HTTP handlers. It created a hidden Send with
an access limit and a private note. The recipient rejected malformed
and off-origin links before making a request. The official SDK requested
a Send grant without a vault login and decrypted the text locally. The
wire check rejected any disclosure of the fragment key, plaintext or
sender-only note. Reusing the grant failed. The test confirmed that
disabling and re-enabling the Send preserved its counter, the limit
stopped a further grant, owner sync read the correct count and closing
the recipient aborted an outstanding request. A delayed configuration
response exposed a cancellation bug. Leaving an empty recipient form
also cancelled the independent registration settings request. With
cancellation scoped to the recipient, the pending settings loaded and
the request on close was still aborted. The command
`npm run test:server -- --send-link` and five Python grant tests exited 0.
The native X11 clipboard and masked input scenario still awaits Linux CI.

The [sharing scenario](consumer/bitwarden/sharing.test.mjs) used two
single-owner fixture teams. The SDK created separate organization keys,
decrypted shared folder names, saved and edited a team note, updated its
collection assignments and transferred a personal login. The record ID,
password history and membership survived another password sign-in. The
test rejected stale, duplicate, empty and cross-team assignments before a
write. It checked the owner in the trash, distinct accessible names for a
folder named like the transfer confirmation, and removal of inaccessible
items and filters on a simulated membership change.

A simulated restricted collection, a rejected write (HTTP 403) and the
session deadline each locked the application and cleared its shared data.
The test drove the deadline callback directly. It did not wait an hour.
The timeout screen cleared the vault before returning to password login.
An [isolated hint request](ci/bitwarden-hint.test.py) checked only a
single in-memory receipt. All thirteen Python tests passed, including server
rejection of an expired session and an old token after reauthentication. Through the
Angular form, registration used a fixed reminder and the pinned SDK.
Opening the hint screen removed the password control and its value.
The client preserved the alias, rejected an external address, recovered
from a simulated service error and displayed the same acknowledgement
for known and unknown aliases. A pending request disabled alias edits.
The lock screen restricted hints to the current alias. Escape and Cancel
both restored the most recent valid alias to sign-in. No email was sent.

The registration test used the pinned request model, an isolated service
with email verification disabled and the SDK's V2 password registration
method. The Angular form rejected 204, null, malformed and failed replies
before collecting a password. It accepted only the latest one-time token
for the chosen alias. The fixture tested replacement, expiry, failed
validation and reuse after completion. The application never included
the token in another API request. A separate run rejected the first
password login after the successful finish. The client returned to sign-in
with an empty password. One registration and two login attempts produced
one successful sync, followed by lock and clean shutdown.

An additional expiration test first reproduced a stale account menu when
the registration deadline elapsed. The repaired client closed the menu,
ignored the stale switch action and discarded the pending signup. A late
deadline callback for an earlier alias left a new registration intact.

The Windows AOT run of `npm run test:server -- --authenticator` and
the seven [fixture HTTP tests](ci/bitwarden-authenticator.test.py) exited
0. The SDK sent a desktop password grant with a device identifier.
The test rejected a mixed-provider response and a wrong password without
showing the code field. Cancel, timeout and a wrong code left the profile
and sync request counts at zero. Enter with two groups of three digits
produced one retry, one profile read and one sync. A second Enter had no
effect. Escape after lock and closing the window with a code entered
both discarded the pending reply. The fixture checks a fixed code. These
checks establish neither live MFA nor a GTK run of the new form.
The [X11 test](ci/bitwarden_desktop_remote.py) covers both Enter and a
button after locking. It still needs a full Desktop ELF.

The first close-after-submit test failed. Closing the window in the
microtask immediately after Enter still let the transport start one
more POST. After binding the original connection signal to the request
and checking it immediately before retry, the same test exited 0 with
zero retries. The normal challenge, registration recovery, anonymous
Send and logical vault checks also passed on the rebuilt client.

The installed Angular 21.2.27 account check exercised the pinned
configuration service through the anonymous loopback endpoint. Both
registration actions disappeared when the fixture disabled registration,
required mail, omitted a field, sent the wrong type or returned HTTP 503.
Sign-in remained available. A successful refresh restored signup. The
server enforced registration policy again at completion.
The broader synthetic sync, sharing and import suite passed after the
two registration steps were introduced. The latest settings and menu
changes have targeted registration and recovery coverage on Windows.
The complete hosted run on this revision is still outstanding.

The original 403 test exposed a missing response URL in the SDK error
path. The transport now uses the validated loopback request URL and
rejects redirected or mismatched responses. The rerun exited 0.
This covers the synthetic service on Windows. There is no evidence here
of multi-user sharing, external service compatibility or GTK execution
of these flows.

The [destination test](consumer/bitwarden/server-import.test.mjs) used
the signed-in client's Angular AOT UI and the pinned import API classes.
Personal and team CSV imports passed, including new and existing folder
references, cancelling, returning to the selected file, resetting consent
when changing a team or shared folder, and rechecking ownership after login.
The fixture rejected an invalid last cipher, a foreign account or collection,
invalid index pairs and attempts to add collection members. Subsequent
counts showed no partially imported rows. The test transport checked
that fixture markers were absent from outgoing writes.

The first V2 JSON round trip failed because this SDK exported PBKDF2
with 600,000 iterations while the reader accepted only the offline
Argon2id envelope. The reader now accepts both exact configurations.
With a shared folder selected, the rerun confirmed a partial personal
export, rejected a changed iteration count and restored the eligible
personal items without copying team records or duplicating folders.
Removing the personal folder reference from the next sync response
forced a lock. Signing in recovered the committed record with no replay.
The Windows server test including cancellation and teardown exited 0.
File inputs and outputs were in memory. GTK and actual Linux files
remain separate hosted checks.

The settings test used the pinned SettingsStateService and navigated
from General to a Security search result
and back. It checked that a hidden invalid draft prevented saving,
that changing a preset preserved custom minutes, and that Cancel and
Save discarded or applied the draft respectively. The test used the
logical GUI with Angular 21.2.27.

The installed consumer compiled the pinned Desktop
`SettingsSelectCardComponent` and its unmodified external template.
The test checked that the projected label referenced the actual dropdown.
A custom duration of 1441 minutes added the error ID before the hint ID.
Changing the duration to 25 removed the error and kept the same widget.
The logical tree and adapter checks passed. The X11 test definition also
checks that invalid input disables Save and correcting it enables Save.
GTK execution and any announcement of the description remain unverified.

The offline profile checks used 14 synthetic items. Three types are
absent from the pinned SDK's JSON export format. The test required
explicit consent to a partial export, reopened the result and restored
11 items across five types. It checked the restored data after locking
and unlocking, rejected damaged input and a wrong password and verified
that cancelling the preview leaves the profile unchanged. CSV staging,
delayed writes and lock also passed using in-memory file adapters.
The two-step personal import test checked search in the pinned source
catalogue, prevention of continuing with a hidden selection, back navigation
without a staged payload or password, and return to the original folder.
The account switcher test opened two synthetic profiles, checked that
switching disposed of the first client, rejected the second password for
the first profile and cleared an incomplete password on the lock screen.
Forgetting an alias left both sealed records intact. Separate metadata
snapshots exercised the five-account limit of the pinned switcher service.

The [PIN test](consumer/bitwarden/pin.test.mjs) on Windows configured
a temporary PIN through the AOT settings form. It checked the password
prompt, cancellation, input clearing, manual Enter and automatic
submission, opening a new SDK client with the PIN envelope, replacement
and disable. After five rejected submissions it verified that the
session was gone and reopened the unchanged profile by password.
It also reopened a record saved with PIN enabled, checked a Unicode
PIN, retained attempts on a read failure and discarded stale unlock
state when the stored profile ID changed. The two-profile test kept
attempt counts separate across switches and removed only the forgotten
profile's PIN. The focused PIN and switcher cases ran together on a new
synthetic profile. The combined export, restore and PIN sequence is also
registered in the hosted profile suite.
The Linux test also requires a password after restarting the ELF.
That restart check awaits a hosted result.

The logical renderer on Angular 21 passed programmatic form submission
with and without an explicit button, rejection of non-submit and foreign
controls, disabled controls, recursive submission suppression, detachment,
reattachment and destruction.

The first visibility regression caught a missing toggle caption when
an unrelated label remained in the same form. The renderer now checks
the actual label association or a matching visible caption. On Angular
21 it passed hiding and showing the bootstrap host, focus release, stale
callback rejection, skipped hidden submitters and stable option indices.
Two additional tests first reproduced an unmasked password after remount
and an attached-child error on a same-frame move. After the fixes a
password field retained its kind across remounts. Moving a live entry
out of a disappearing container and back retained the widget and delivered
each edit once.
The installed-package test also hides and restores a 300-entry select,
changes its bound selection while hidden, then sends a stale event from
the released widget. The X11 scenario is defined in the workflow. It
has not yet run on this revision.

The logical renderer exercised 512 choices, navigation without a change
event, selection, reordering and reuse of the same dropdown. An independent
consumer installed the tarball, reinstalled offline and rebuilt
the external template with 300 choices on Angular 18.2.14, 19.2.25,
20.3.36, 21.2.27 and 22.3.3. On each of these five rows a separate external form called
`requestSubmit()` twice. Each input delivered one submit event, no
click and a visible count change. All five rows still need hosted
results for this addition. The GTK test definition compiles the same workspace template
with its dropdown and checks an adjacent choice with X11 input.
The independent ticket desk
check passed 100 editor cycles. The Angular 18.2.14 Taiga consumer exposed
a TypeScript 5.5.4 error in the disabled fieldset traversal. After the
loop fix, the installed package linked 49 libraries and passed the hint,
switch, dropdown, save, notification, reopen and cleanup checks offline.
These results cover the Windows
test adapter. Linux file operations, the SDK in an ELF and the three
X11 application launches still need hosted evidence on this revision.
See [scope and reproduction](consumer/bitwarden/README.md).

## Native scrolling

The Angular 21.2.27 scene test exercised a retained viewport, horizontal
and vertical focus reveal, overlay space, reset, hide, restore and close.
The logical adapter supplies bounds for this test. The independent
consumer builds a long external template with a return button and checks
that changing the scroll position retains the select and other controls.
The X11 scripts add wheel input, a short window and Ctrl+F recovery.
These GTK scenarios still need native evidence. Tab traversal into
fully clipped controls is a separate open check. No Wayland run is claimed.

## Scheduling repeated builds

The external consumer, ELF, GTK counter, ticket workspace and workspace
acceptance workflows group development pushes by workflow and branch.
The Taiga and Desktop workflows group PR runs by
workflow and pull request. In each group the running job continues and
only the newest additional run waits. Default-branch pushes, manual runs
and the tag release workflow use separate groups. See
[GitHub's concurrency rules](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency).
The YAML check compared triggers, permissions, jobs and matrices to
the previous revision for the grouped push workflows. Only the two extra
Angular 21 probe steps and the new concurrency settings were excluded
from that comparison.
Hosted results still need to match the candidate commit.

## Build and Node witness

Observed on Windows with Node 22.22.3, using the local two-CPU BelowNormal
wrapper. Each row ran Angular full AOT, esbuild, then the bundled fixture via
Node. The results cover only the logical renderer path.

| Angular core / compiler / compiler-cli | TypeScript | Scheduling | AOT and Node witness | Nona ELF | GTK |
| --- | --- | --- | --- | --- | --- |
| 18.2.14 | 5.5.4 | Experimental zoneless provider | PASS | PASS | Counter PASS |
| 19.2.25 | 5.8.3 | Experimental zoneless provider | PASS | PASS | Counter PASS |
| 20.3.36 | 5.9.3 | Stable zoneless provider | PASS | PASS | Counter PASS |
| 21.2.27 | 5.9.3 | Default zoneless | PASS | PASS | Counter PASS |
| 22.3.3 | 6.0.3 | Default zoneless | PASS | PASS | Counter PASS |

The npm registry returned `latest=22.3.3` and HTTP 404 for both core and
compiler-cli at 22.3.4, while the official GitHub latest-release page showed
22.3.4. The table pins the highest installable stable release observed.
[Angular release](https://github.com/angular/angular/releases/tag/v22.3.4).
[Angular compatibility table](https://angular.dev/reference/versions).
[npm versions](https://www.npmjs.com/package/@angular/core?activeTab=versions).

Every successful row printed its Angular version, `rendered 0, 2, 4` and
`PASS 2/4 destroyed=1 listeners=0`. The fixture uses Angular's scheduled
change detection and `ApplicationRef.whenStable()` after each event.
The bundle input audit disallows platform-browser, Angular Common, Angular
Compiler (JIT) and Zone.js. The probe checks that window and document globals
are absent. Bootstrap uses Angular's private core entry point and root injector
scope, with an ErrorHandler and the native renderer factory.

## Angular 22 bootstrap and AOT boundaries

With a directive-free standalone template, 22.3.3 generated `ɵɵdomElementStart`
and `ɵɵdomListener`. Importing a standalone marker directive gives ngc the
full renderer compilation mode. The build asserts the renderer listener
instruction is emitted. Passing a root object directly triggered a reference
to the browser's `Element` global from Angular 22 argument normalization.
Passing the named renderer host selects Angular's string overload and the
renderer resolves the name to its owned root.

Angular core 22 reads a style head even without an installed shared styles
service. The adapter sets Angular core's internal document reference to a
frozen object with only `head: null`. The fixture has no document global,
document injection provider, style host provider or document methods. The
adapter is specific to this style-free path.

Hosted evidence on adapter commit `550ba480081fb423a582396dd341c9f516052444`
passed all five [AOT ELF rows](https://github.com/nona-friends/angular-nona-compat/actions/runs/50235042506)
and all five [native GTK counter rows](https://github.com/nona-friends/angular-nona-compat/actions/runs/50235042673).
Each native row compiled and executed an ELF with GTK on X11/Xvfb, while the
counter registered ten clicks and clean shutdown. The commit merged via [PR #10](https://github.com/nona-friends/angular-nona-compat/pull/10).
These are counter results; medium workspace and external consumer acceptance
use their own workflow receipts. A later exact-tag release must run all gates again.

The first native workspace test failed on mouse coordinates in
[run 50235519405](https://github.com/nona-friends/angular-nona-compat/actions/runs/50235519405).
After switching to window-relative accessible bounds, the next run advanced
through paging, filtering and the cancel/reopen sequence, but failed an AT-SPI
text assertion. Its screenshot showed the expected initial editor title.
The revised scenario waits for the full native text using the reported
character count. See [run 50236822603](https://github.com/nona-friends/angular-nona-compat/actions/runs/50236822603).

The corrected medium desk passed native paging, Cyrillic search, filter,
cancel, save, undo and clean close on commit
`4da1ae9e1e55ddda4a6314b98717127253b8f773`.
[Run 50238476133](https://github.com/nona-friends/angular-nona-compat/actions/runs/50238476133)
used Ubuntu 24.04, GTK 4.14.5 and X11/Xvfb. The accessible editor returned
the edited title, the original title after cancel/reopen, and the new title
before save. The downloaded ELF matched the receipt SHA-256
`3dca4666737e13e359ee95cbe2f16df70d368eedcc67e56efc4207ab0a8e4a54`.
The longer 250/1000-record performance and lifecycle acceptance remains
separate from this smoke scenario.

The hosted 1,000-record workspace acceptance passed on
`4aba76750bfd323eacf5a1727738a16bb8b1d368`.
[Run 50238501626, acceptance (1000)](https://github.com/nona-friends/angular-nona-compat/actions/runs/50238501626)
verified native focus, caret and selection during sorting, search, page and
editor operations, validation, save/cancel, undo and process shutdown.
Thirty input-to-observed-accessible-label samples produced p50 1646.5 ms,
p95 2258.6 ms and p99 2259.7 ms. Startup to the observed label was 4023.3 ms.
RSS was 151340 KiB initially and 164752 KiB at the end; the ELF was 32747520
bytes. The downloaded ELF matched the recorded SHA-256
`3f137b70b8b617f18a46f6fe1eaedb5f3e0e1736a1752004b0885a53619bd256`.
These timings include the X11 input and accessibility observer overhead.
The 250-record row in the same run also passed all 100 native editor cycles.
The downloaded ELF matched the same SHA-256 as the 1,000-record row;
each cycle restored the baseline visible native control count after cancel.
The 250-record receipt reported 30 samples, startup 4105.0 ms,
p50 1675.6 ms, p95 2303.2 ms, p99 2305.8 ms, RSS 151764 KiB initially and
165596 KiB at the end, and clean process shutdown.

Comparable native X11/Xvfb results for
[Vue 3.5.22](https://github.com/nona-friends/vue-nona-compat/actions/runs/50238448519)
and Angular 18.2.14, both built using Nona v0.38.0:

| Dataset | Framework | ELF bytes | Startup to label, ms | RSS start/end, KiB | p50/p95/p99, ms |
| --- | --- | ---: | ---: | ---: | ---: |
| 250 | Vue | 27344896 | 4087.2 | 147880/159192 | 1656.7/2253.9/2255.1 |
| 250 | Angular | 32747520 | 4105.0 | 151764/165596 | 1675.6/2303.2/2305.8 |
| 1000 | Vue | 27344896 | 4189.8 | 149948/160848 | 1667.9/2275.2/2279.5 |
| 1000 | Angular | 32747520 | 4023.3 | 151340/164752 | 1646.5/2258.6/2259.7 |

These separate hosted runs measure time from keyboard input to the changed
observed accessibility label. They include test-driver, X11 and AT-SPI overhead,
so they do not establish comparative framework-only rendering latency.

The Angular 18 installed consumer test passed on
`5f40bfa790f2dfbc9f649b4600d9eff6bb96fd77`, job
[154946976213](https://github.com/nona-friends/angular-nona-compat/actions/runs/50239055863/job/154946976213).
It installed the local package, reinstalled its dependencies offline,
rebuilt the AOT template, compiled the external application into ELF and
observed the changed template and a real GTK button click in Ubuntu 24.04
with GTK 4.14.5. Shutdown was observed and the extracted ELF hash checked
against the archived receipt:
`eb89ce98e94e6542d2be5be99252186adf2c6732cece95a0b8d0327e0d61c63c`.

Verified with `validate.ps1 <major>` under the workspace CPU wrapper.
Each final invocation returned 0. These SHA-256 values identify the local
JavaScript witnesses produced on Windows.

```text
18  0ca3b71afe3dd08237c4ef71b12f949cd5f6dfd654ecd7d9547237030bff12f6
19  998013bd9036e6e4d6a2c3580570aced5821fef883c057c590800543b6f03c38
20  41078f6126b92af985fbb9b087fe57931e4abd257693a6d774413928d1220e81
21  57b41252b7593e8804697f82539e12f2e397e530a6c48fdf72ecd4a1659230d8
22  8273b8e8fdd27ea946c77909b2f8ed91c87d7bcd9a5382604a4e0679cf1455fe
```

## Release-candidate acceptance deadline

The shared AT-SPI/X11 acceptance driver reached its 1500-second outer
deadline in the [Vue candidate run](https://github.com/nona-friends/vue-nona-compat/actions/runs/50248482974/job/154977821964)
while still exercising editor controls. The Angular candidate uses the same
driver. Its observation deadline is now 2100 seconds and its job timeout 50
minutes. All 100 editor cycles, 30 samples, state assertions and clean process
shutdown remain required. The original Vue run remains a failed run.
