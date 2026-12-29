# Unchanged Angular application check

The first gate compiles the [open-source Desktop renderer](https://github.com/bitwarden/clients/tree/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop).
It installs the packed compat CLI in a dedicated build directory and tests
the original project with its pinned Angular AOT toolchain. There is no app-specific replacement component or second entry
point. The check uses the renderer config selected by the original webpack
build. It inherits the source TypeScript settings and Angular template checks.

Run the **Unchanged Angular Desktop AOT** workflow on a hosted Linux runner.
To reproduce on a fresh Linux runner with Node 24.22.2 from the compat root:

```sh
node --test --test-concurrency=1 ci/unchanged/lock.test.mjs
git clone --filter=blob:none --no-checkout https://github.com/bitwarden/clients.git out/desktop-tools/client
git -C out/desktop-tools/client sparse-checkout set apps/desktop libs
git -C out/desktop-tools/client checkout --detach 6fdd01bf2bdcee11012e77942ebdff66062b3296
node ci/unchanged/desktop.mjs prepare
(cd out/desktop-tools && npm ci --ignore-scripts --no-audit --no-fund)
node ci/unchanged/inspect.test.mjs
node ci/unchanged/timers.test.mjs
node ci/unchanged/preload.test.mjs
node ci/unchanged/styles.test.mjs
node ci/unchanged/zone.test.mjs
node ci/unchanged/desktop.mjs compile
```

The dependency list selects build inputs from the pinned upstream npm lock.
The generated manifest, lock, node_modules, compiler configuration, output and
receipt are siblings of the client checkout. Electron supplies types only.
The original desktop-napi declaration is copied into the external tools.
The explicit [style plan](desktop-styles.json) enables execution of the
reviewed upstream PostCSS and Tailwind configs in a temporary directory
after checking all three config hashes. No client postinstall, webpack
configuration, Angular application code, native addon or service runs.
The source fingerprint includes the checkout's files and directories except
Git metadata. The job also checks for tracked, untracked and ignored changes.

The driver invokes the following command from out/desktop-tools after
installing the original type declaration. It checks the checkout fingerprint
again after the command and verifies the emitted Angular definitions.

```sh
./node_modules/.bin/angular-nona client build --project desktop --tsconfig apps/desktop/tsconfig.renderer.json --style-plan ../../ci/unchanged/desktop-styles.json --preload-plan ../../ci/unchanged/desktop-preload.json --elf --source-locations
```

This command currently must **exit 2**. The driver expects successful AOT
followed by rejection in the native host check. It requires source locations
for both entry listeners at lines 20 and 21 and the reload request in
app.component.ts. It checks for unresolved binary and Node imports, compares
all unresolved globals with the inspection and rejects any bundle or ELF.
A crash, unrelated failure or unexpected success fails this test. Replace
the negative assertions with launch tests when these requirements are met.

The [preload plan](desktop-preload.json) pins the original exposure, object
exports, platform module and build flag function. The driver checks the
webpack configuration digest and selects the production build string
which that configuration passes to DefinePlugin. It verifies all six
`ipc.platform.isDev` reads in emitted modules using the installed linker
in memory. The source entry retains its production-mode branch and its
two document listeners. They still block native linking by default. A
second pass checks the opt-in cancellation policy in the original emitted
entry only. The complete Desktop graph still has unresolved requirements. A separate
synthetic application exercises a different exposure and build flag,
including execution without Electron, a preload or a global bridge.

The hosted workflow splits the GTK builds across three runners. Each runner
checks out the same revision, installs its own packed toolchain and compiles
the original Desktop entry. The lookup and input checks read helpers from
that local AOT output. No client sources or compiled modules move between
runners. The compiler and linker diagnostics for Desktop remain separate
from the GTK tests on independent applications.

Each group uploads its own `desktop-check-*` diagnostics, including partial
results on failure when available. The final `desktop` job requires all
groups to pass. It compares the upstream revision, input tree, package
integrity and AOT output hashes, then checks the per-scenario ELF digests,
exit codes and logs before publishing `desktop-aot-receipt`. Run
`node --test --test-concurrency=1 ci/desktop-receipts.test.mjs` to check
the workflow assignments and rejection of mismatched receipts locally.

The startup fixture runs the same ELF with a plain environment and with
synthetic Linux packaging flags. Both runs need separate logs and successful
exit codes. The combined artifact includes four JSON files for the original application.
receipt.json records the input and output fingerprints, package integrity,
compiler versions, separate AOT and CLI exit codes and native link status.
build/requirements.json lists the blocking imports and globals, with exact
original locations where available. Source maps stay in the build directory.
The ngc JavaScript digest includes sourceMappingURL comments in this run.
build/inspection.json lists partial libraries, external imports and free
host references in application JS. Angular Linker transforms partial libraries
in memory. The JS inventory keeps platform, binary and stylesheet imports
external. A separate processing step follows the two stylesheet imports
from the original ngc entry and scans all configured Tailwind content in
the checkout. build/styles.json records hashes, origins and warnings. The
driver verifies generated selectors and CSS hashes without uploading the
generated CSS. An independent Angular workspace exercises the installed
native linker and computed colors, text size and padding in memory.
This gate exercises the native entry up to its host check. It establishes
neither a successful Desktop link nor a launch or any route coverage.

## Angular value providers and platform reads

After preparing the tools above, use the installed CLI and the pinned
Nona compiler on Linux x86-64. Run from the compat root.

```sh
node ci/unchanged/host-values.test.mjs out/desktop-tools out/desktop-tools/client --elf
node ci/unchanged/host-values-memory.mjs out/desktop-tools
dir="$PWD/out/desktop-tools/host-values-native"
mkdir "$dir/receipts"
docker run --rm -v "$dir/application:/native:ro" -v "$PWD/ci/unchanged:/ci:ro" \
  -v "$dir/receipts:/receipts" ubuntu:24.04 bash /ci/gtk.sh host-values
test "$(cat "$dir/receipts/native.exit")" = 0
```

Use `--keep` in place of `--elf` for just the first two commands.
The separate Angular 21 application imports the original platform helper
byte for byte. It compares all three emitted modules with plain ngc and
checks the input tree including installed dependencies and build output.
The memory test checks identity, page classes, listener removal, locale
precedence and cleanup after failures. The X11 check generates a Russian
locale in the container, reads the initial and clicked text through
accessibility and verifies teardown. The Desktop AOT gate separately
checks seven original source locations. Neither check establishes a
Desktop window or coverage of any Desktop route.

## Event target types, window activation and focus

The original settings search uses `event.target instanceof HTMLInputElement`
and a `Node` check on the next focus target. The Desktop AOT inspection
checks both sites, the dialog focus guard and the row activation guard.
The latter still needs text selection. The independent app below exercises
the linker with standard Angular templates and synthetic search entries.

```sh
node ci/unchanged/timers.test.mjs out/desktop-tools
node ci/unchanged/guards.test.mjs out/desktop-tools out/desktop-tools/client --elf
dir=out/desktop-tools/guards-native
mkdir "$dir/receipts"
docker run --rm -v "$PWD/$dir/application:/native:ro" -v "$PWD/ci/unchanged:/ci:ro" \
  -v "$PWD/$dir/receipts:/receipts" ubuntu:24.04 bash /ci/gtk.sh guards
test "$(grep -Fxc 'PASS guards destroy 1' "$dir/receipts/events.log")" = 1
```

Run the Desktop compile step first. With `--elf`, the fixture reads the
original search function and the `isNothingFocused` declaration from
the emitted Desktop modules. Without the flag it transpiles those pinned
sources in isolation for the memory test. Both paths verify both source
blobs, use a separate npm lock and compare all three emitted modules with
a direct ngc build.
The input snapshot covers dependencies, build output and newly created
files. The status moves from Ready through ranked matches and an empty
result, then returns to Ready after Clear. The GTK check types into the
native search field. The memory check also verifies selector errors, the
retained input and the absence of an extra input event on reset.

The memory test sends duplicate activation notifications, keeps the
focused field during deactivation and checks listener cleanup. It tests
a hidden control and a CSS-hidden group before widget disposal. In Xvfb
the X11 driver switches to a separate xmessage test window and back. It
uses Tab and Return to remove a focused button. The Angular component
uses `afterNextRender` to check the original predicate and restore focus.
The driver then types into the field without clicking. This covers X11
only. No window activation result can be inferred from a cross-build.

The hosted job keeps the receipt and GTK diagnostics only. The helpers and
their executable stay on the runner. This exercises two functions in
an independent component. The Desktop settings screen, the dialog and the
full client still require separate execution evidence.

The independent app also sets a body class before bootstrap. The memory
test switches the page and body classes from outside Angular. It checks
the label color, retained native controls, unchanged host class, invalid
token handling and destruction. Global styles come from a separate CSS file.

## Angular animation triggers

The pinned Desktop entry imports OssModule, which in turn imports
`BrowserAnimationsModule`. The graph check records this dependency. For
runtime coverage, use the separate Angular 21.2.20 project below. The CLI
and the original application's npm packages live in separate directories.

```sh
node ci/unchanged/animations.test.mjs out/desktop-tools out/desktop-tools/client --elf
dir=out/desktop-tools/animations-native
mkdir "$dir/receipts"
docker run --rm -v "$PWD/$dir/application:/native:ro" -v "$PWD/ci/unchanged:/ci:ro" \
  -v "$PWD/$dir/receipts:/receipts" ubuntu:24.04 bash /ci/gtk.sh animations
test "$(grep -Fxc 'PASS animations destroy 2 2' "$dir/receipts/events.log")" = 1
```

The fixture uses a standard NgModule, external HTML and CSS, Zone.js and
Angular state triggers. The test compares the ngc output and hashes the
input including node_modules and dist. The memory run checks intermediate
colors, transition events, reversal, retained controls and cancellation
during shutdown. The GTK X11 check clicks the real button and reads both
status changes through accessibility before closing the window. It does
not measure intermediate pixels. Omit `--elf` for the memory tests alone.

The linker binds only the synchronous animations entry point. The native
factory uses Angular's animation engine and renderer from
`@angular/animations/browser`. In this revision the engine reads the root
through `doc.body`. The existing logical tree supplies that reference
directly, without a global document or a DOCUMENT provider. A native
driver resolves tree queries and updates the text and background alpha
channels. Only explicit opacity states and keyframes on separate text
elements are covered. An isolated negative test imports the pinned
upstream dialog trigger byte for byte and expects a diagnostic for its
unsupported transform. No client code or dialog bundle is uploaded.
These checks do not establish Desktop launch or dialog support.

## Native built-in modules

With the installed Desktop tools above, run the independent check on
Ubuntu x86-64. Omit `--elf` for a build and memory test only.

```sh
node ci/unchanged/builtins.test.mjs out/desktop-tools out/desktop-tools/client --elf
dir=out/desktop-tools/builtins-native
mkdir "$dir/receipts"
docker run --rm -v "$PWD/$dir/application:/native:ro" \
  -v "$PWD/ci/unchanged:/ci:ro" -v "$PWD/$dir/receipts:/receipts" \
  ubuntu:24.04 bash /ci/gtk.sh builtins
test "$(grep -Fxc 'PASS builtins destroy 1' "$dir/receipts/events.log")" = 1
```

The ordinary test project uses a separate offline npm install, with the
same registry pins as the external profile. The test compares both output
modules with ngc and checks the complete input tree, including dist and
node_modules. It uses the original shared text codec polyfill with its
Git blob ID checked. That file comes from libs/shared. It supplies no
Desktop route coverage.

A click sends Cyrillic text through a Buffer, a PassThrough stream and a
one-shot EventEmitter listener. The test checks two event module spellings,
text encoding and decoding, URL parsing, a path basename after normalization
and three POSIX normalization results from the locked path-browserify.
Node supplies the six modules in the memory test. The GTK job runs the
ELF with Nona's own modules in a clean Ubuntu container without Node.
The job saves hashes, binding records and exit receipts, without distributing
an executable that contains upstream code.

The original Desktop inspection reports candidate imports separately.
This includes both the path import and the literal URL require in the
common utilities. A listed binding does not establish that every API in
the dependency runs on Nona. The CLI also has negative tests for unsupported
modules, dynamic import and indirect loading.

## Angular 18–22

The external consumer matrix creates a minimal standalone npm application
with an ordinary browser entry, an external template and a component
stylesheet. It uses the framework's zoneless provider on 18–20 and default
scheduling on 21–22. The standard build uses ngc, the Angular linker and
esbuild. This fixture has no angular.json. The native CLI receives the
original path through `--entry`. A separate NgModule fixture exercises
angular.json and rejects attempts to override a configured entry.

On a fresh Linux x86-64 checkout with Node 22.22.3, select one row.

```sh
major=22
node ci/unchanged/majors.mjs prepare "$major"
dir="out/major-$major"
(cd "$dir-client" && npm ci --ignore-scripts --no-audit --no-fund && npm run build)
(cd "$dir" && npm ci --ignore-scripts --no-audit --no-fund)
node ci/unchanged/preload.test.mjs "$dir"
node ci/unchanged/majors.mjs compile "$major" --elf
node ci/unchanged/zone-majors.test.mjs "$dir" --elf
mkdir -p "$dir/receipts"
docker run --rm -v "$PWD/$dir/build/application:/native:ro" \
  -v "$PWD/ci/unchanged:/ci:ro" -v "$PWD/$dir/receipts:/receipts" \
  ubuntu:24.04 bash /ci/gtk.sh major
for app in zone-standalone zone-module; do
  mkdir -p "$dir/receipts/$app"
  docker run --rm -v "$PWD/$dir/$app/application:/native:ro" \
    -v "$PWD/ci/unchanged:/ci:ro" -v "$PWD/$dir/receipts/$app:/receipts" \
    ubuntu:24.04 bash /ci/gtk.sh zone-major
done
```

The browser build includes platform-browser and has its own lock and
dependency tree. Only the external tools install the compat tarball.
The native check compares the emitted AOT entry byte for byte, checks
that the browser platform is absent in the linked bundle and snapshots
the complete client directory, including node_modules and dist. Omitting
`--elf` runs only through the memory test. The browser check measures
compilation, without launching a browser. The GTK step needs a real ELF.
X11 input must update the accessible labels twice, then closing the
window must print the 2/4 destroy marker exactly once and exit cleanly.
Each hosted row collects a separate `angular-workspace-gtk-<major>` artifact.

The same row builds two additional Angular projects with Zone.js. The
standalone project declares a polyfill in angular.json. The NgModule project
imports Zone.js in TypeScript. Angular 18 uses 0.14.10. The other rows
reuse the 0.15.1 integrity pin from the Angular 19 lock. Angular 21–22
explicitly request zone change detection in the application providers.
The zoneless control has the same installed Zone.js package.

Each project installs regular npm dependencies in a separate directory
using the npm cache populated by the first install. Its normal build runs
ngc, the Angular linker and esbuild with the configured polyfills. Both
Zone.js and platform-browser must appear in the browser graph. The
external tool must emit identical AOT entry code, omit platform-browser
from the native bundle and preserve all files including node_modules and dist.
Two clicks update ordinary fields in the listener, Promise and timer.
The constructor and all three callbacks check the active NgZone. The
memory check verifies widget identity, listener cleanup and stale events.
GTK X11 must show all three counts and log one teardown on close. Inspect
`zone-proof.json` for the browser and AOT hashes and memory result, and the matching
receipts directory for the process exit and system libraries.
Without `--elf`, use `--keep` to retain only the build and memory evidence.

For a new major, pin a core matrix row, add matching common and
platform-browser lock entries in workspace-peers.json, review its scheduler,
Zone.js peer range and module bootstrap options, and extend the supported
range and CI matrix.
Require both builds and the native event and teardown checks before
recording that version as verified.

## TodoMVC

The independent GTK workflow uses the [original Angular example](https://github.com/tastejs/todomvc/tree/ff43b02e59dfa604386bb382034b2cd07c2bcd8a/examples/angular).
Run these commands from a fresh compat checkout on Ubuntu 24.04 x86-64
with Node 24.22.2 and Docker. All generated files stay outside the application.

```sh
git clone --filter=blob:none --no-checkout https://github.com/tastejs/todomvc.git out/workspace/client
git -C out/workspace/client sparse-checkout set examples/angular
git -C out/workspace/client checkout --detach ff43b02e59dfa604386bb382034b2cd07c2bcd8a
node ci/unchanged/todomvc.mjs prepare
(cd out/workspace && npm ci --ignore-scripts --no-audit --no-fund)
node ci/unchanged/module.test.mjs
node ci/unchanged/todomvc.mjs compile
(cd out/workspace/native && node ../../../ci/unchanged/memory.mjs)
mkdir out/workspace/receipts
compiler=$(find out/workspace/native/out/21/sdk -type f -name nona -print -quit)
test -x "$compiler"
"$compiler" build "$PWD/ci/unchanged/drop-probe.mjs" --target linux-x64 -o out/workspace/registration
sha256sum out/workspace/registration > out/workspace/receipts/registration.sha256
docker run --rm -v "$PWD/out/workspace/native/application:/native:ro" \
  -v "$PWD/out/workspace/registration:/registration:ro" \
  -v "$PWD/ci/unchanged:/ci:ro" -v "$PWD/out/workspace/receipts:/receipts" \
  ubuntu:24.04 bash /ci/gtk.sh
test "$(cat out/workspace/receipts/registration.exit)" = 1
sha256sum -c out/workspace/receipts/registration.sha256
```

The small registration probe records a known limitation in the pinned Nona
SDK. It must register and remove a pointer listener on both a column and
an entry. Registering dragover and drop must produce the four specific
diagnostics in gtk.sh. Keep its exit code 1 and log separate from the
interactive application, which must exit successfully. Revisit the probe
when the SDK adds these events. Registration alone cannot prove file delivery.

### GTK drop rejection

After the Desktop prepare and compile steps above, run from the repository
root on a Linux x86-64 host with Docker.

```sh
node ci/unchanged/drops.test.mjs out/desktop-tools out/desktop-tools/client --elf
node ci/unchanged/drop-policy.test.mjs out/desktop-tools
dir=out/desktop-tools/drops-native
mkdir "$dir/receipts"
(cd "$dir" && sha256sum application > receipts/SHA256SUMS)
docker run --rm -v "$PWD/$dir/application:/native:ro" \
  -v "$PWD/ci/unchanged:/ci:ro" -v "$PWD/$dir/receipts:/receipts" \
  ubuntu:24.04 bash /ci/gtk.sh drops
(cd "$dir" && sha256sum -c receipts/SHA256SUMS)
```

The test verifies the upstream entry blob and copies only its two
cancellation statements into a separate standalone Angular application.
It checks unchanged inputs and identical entry JS before native linking,
exit 2 by default, then an explicit `--gtk-reject-drops` build. The
instrumented test checks controller phases and reference ownership,
including field replacement, reparenting, direct listener errors and
shutdown on a failed refresh. It cannot certify native event delivery.

The Xvfb test uses a separate GTK drag source and an accepting GTK field
as a control. It needs X11 RECORD and python3-xlib. Within this isolated
display it matches XdndPosition and XdndStatus for the three test clients.
It checks a second movement inside the field because the first status
can be negative even for an accepting field. It checks plain text and an inert URI with a
text fallback before and after replacing the application field. It also
checks selection, ordinary typing and exactly one destroy on exit.
The test covers X11 only. URI-only transfers, files, Wayland and the
complete Desktop runtime remain outside this check. No client code or
application binary is included in the uploaded receipt.

The compile step runs the installed `angular-nona client/examples/angular native
--skip-script node_modules/todomvc-common/base.js --elf` from the external
tools directory. The browser site's global script is omitted. The original
Zone polyfill, bootstrap, Angular Forms, Router, components, service
and three stylesheets remain inputs. The test checks the original 27 files
and rejects changes including ignored and untracked files. No client source
or binary is uploaded. The workflow retains receipts and diagnostic logs.

The memory check exercises input, filtering, hover, double-click editing,
cleanup and widget identity using a test output device. The separate GTK
test runs only the ELF in Ubuntu, drives Cyrillic input and filtering with
X11 under Xvfb, observes GTK through AT-SPI and checks exit status. It does
not cover Wayland. See the actual workflow conclusion for execution status.

## Original settings helper in an isolated view

After preparing the external Desktop tools, the following additional check
uses the original [settings helper](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/accounts/settings/search/reveal-settings-row.ts)
as an input to a small standalone Angular application. It verifies the Git
blob and stages the file byte-for-byte in a temporary test workspace.
The normal AOT output still contains the original observer. Only the
external native linker binds it to structural changes in the renderer.

```sh
node ci/unchanged/lookup.test.mjs out/desktop-tools out/desktop-tools/client --elf
mkdir out/desktop-tools/lookup-native/receipts
docker run --rm -v "$PWD/out/desktop-tools/lookup-native/application:/native:ro" \
  -v "$PWD/ci/unchanged:/ci:ro" -v "$PWD/out/desktop-tools/lookup-native/receipts:/receipts" \
  ubuntu:24.04 bash /ci/gtk.sh lookup
```

This executes the original `waitForElement`, `revealSettingsRow` and
`clearSettingsRowHighlight` functions with a synthetic view. A hidden input
and a disabled button precede the intended field. Two large spacers put
the row outside the initial viewport. The X11 test checks the scroll
counter, the center of the row, GTK focus, removal and timeout. Nona 0.38
sets sensitivity on the [clipping container](https://github.com/nona-friends/nona/blob/v0.38.0/src/runtime/gui-input.ts#L1608-L1610).
AT-SPI can still report the button itself as sensitive. The driver checks
the ancestor chain, types into the focused field and clicks the disabled
button across two independent mounts. Clicking outside the field can
blur it. The button must not take focus. An unexpected activation changes
the Angular label permanently and fails the check after removal. In memory
the test injects an activation even when the widget is disabled. It also
covers highlighting with a fixture stylesheet, the plain row fallback,
one-shot blur cleanup, duplicate IDs after tracked reordering,
disconnection and pending callbacks on both application and window teardown.
Only receipts for this view are uploaded. The test does not cover the
Desktop settings route, actual theme colors, transitions or services.

The same fixture uses the standalone `CustomBlockScrollStrategy` declaration
from the pinned dialog service. With `--elf` it reads the Desktop AOT output.
For a local memory test it transpiles the original source using TypeScript.
The only addition to the isolated declaration is a test export. A small
global stylesheet applies the overflow rule and selects Locked or Unlocked
based on the body class. The full Desktop graph check also verifies both
operations in the modal service.

In memory the test starts at a nonzero offset, attempts three viewport
changes, then checks the retained input and application event count.
Under Xvfb the driver sends wheel input to the locked view, observes the
rendered position and scroll counter after unlocking, then verifies that
the same wheel input moves the unlocked view. These checks do not exercise
the full Desktop dialog, nested scrolling or Wayland.

## Measure projected rows with Angular CDK

After preparing the external Desktop tools, run the following from this repository.

```sh
node ci/unchanged/query.test.mjs out/desktop-tools out/desktop-tools/client --elf
dir=out/desktop-tools/query-native
mkdir -p "$dir/receipts"
docker run --rm -v "$PWD/$dir/application:/native:ro" -v "$PWD/ci/unchanged:/ci:ro" \
  -v "$PWD/$dir/receipts:/receipts" ubuntu:24.04 bash /ci/gtk.sh query
```

The test pins the original
[item sizing directive](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/angular/src/directives/cipherListVirtualScroll.directive.ts)
and uses CDK 21.2.9 from the upstream lock. This test and the settings lookup
test target ES2016 like the original Desktop renderer. An Angular component
projects tracked rows. The test calls the directive's measurement callback,
checks the updated CDK item size, removes rows and checks static query
membership against fresh lookups. The memory test also varies the reported
bounds while CSS stays unchanged. The GTK X11 test uses native button input
and waits for each rendered result. Only the test report and receipts are
uploaded. Full CDK virtualization and the Desktop vault screen remain untested.

## Original startup settings helpers on a Linux target

The [external plan](desktop-preload.json) pins the preload chain, local
platform checks and TypeScript enum sources. It specifies a Linux x86-64
target and a production build. The inspector must link only approved
field reads and the reviewed application version request. The original
renderer still contains unsupported IPC calls, including process reload.
The version check follows the [renderer request](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/platform/services/electron-platform-utils.service.ts#L81)
through the preload and the main service handler. The packaged manifest
is `apps/desktop/src/package.json`. The full Desktop job checks its
webpack copy rule, service construction and emitted call site.
The launch plan follows the original AppImage, Snap and Flatpak
predicates. Four renderer reads are checked in the Desktop graph.
The independent workspace compares all three flags against the original
pinned helper functions for 108 synthetic combinations. The reference
test runs only the helper module with a synthetic process object.
In memory a second read after changing the environment checks that the
initial values survive. GTK uses the same ELF twice with the variables
absent and with synthetic packaging values. These are packaging signals
only. This does not test an actual installation of any package format.

After preparing the Desktop toolchain, run the following on Linux x86-64.

```sh
node ci/unchanged/preload.test.mjs
node ci/unchanged/target.test.mjs out/desktop-tools out/desktop-tools/client --elf
dir=out/desktop-tools/target-native
for mode in target target-packaged; do
  mkdir -p "$dir/receipts/$mode"
  docker run --rm -v "$PWD/$dir/application:/native:ro" \
    -v "$PWD/ci/unchanged:/ci:ro" -v "$PWD/$dir/receipts/$mode:/receipts" \
    ubuntu:24.04 bash /ci/gtk.sh "$mode"
done
```

The isolated fixture compiles the unmodified
[startup settings functions](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/apps/desktop/src/app/accounts/settings/general/startup-settings.ts)
and their enum imports. A declaration file provides only the types of
the selected fields. The external linker supplies the verified values.
The window checks visibility, package flags and the Linux device value,
then a button requests the packaged version and invokes the original
description helper. The fixture compares ordinary ngc output byte for
byte with the pre-link AOT output and checks that the request survives
in those files. Both the in-memory and GTK checks wait for the version
and description to appear after the click. The test never
attempts to change OS startup settings. Only reports and logs are uploaded.
It provides no evidence of a running Desktop settings screen.

## Original responsive utility in an isolated view

After installing the pinned Desktop toolchain above, run the following
on Linux x86-64 from the repository root.

```sh
node ci/unchanged/media.test.mjs out/desktop-tools out/desktop-tools/client --elf
dir=out/desktop-tools/media-native
mkdir -p "$dir/receipts"
docker run --rm -v "$PWD/$dir/application:/native:ro" \
  -v "$PWD/ci/unchanged:/ci:ro" -v "$PWD/$dir/receipts:/receipts" \
  ubuntu:24.04 bash /ci/gtk.sh media
```

The test checks both upstream Git blobs before using the original
[root font utility](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/components/src/shared/root-font-size.ts)
and
[responsive utility](https://github.com/bitwarden/clients/blob/6fdd01bf2bdcee11012e77942ebdff66062b3296/libs/components/src/utils/responsive-utils.ts)
in a temporary standalone fixture. With `--elf` or `--keep`, the test first
installs the locked Angular 21.2.20 dependencies offline in a separate
consumer directory without compat. It compares the three ordinary ngc
outputs with the corresponding AOT files from the native command. It also
checks the entire consumer tree including node_modules and dist.

The original utility reads 14px before bootstrap. At 768px the root size
becomes 112.5% of 16px. The component and its native label must agree
on 21px and 27px for 1.5rem, independently of a 13px body rule. The
memory test checks widget properties, while GTK checks the reported sizes
through accessible labels. The module's read and signal helpers,
an independent RxJS subscription and CSS must agree at the 768 pixel
boundary. The memory run checks nested CSS without a signal change, duplicate
sizes, listener removal and both teardown paths. The GTK step requests
three X11 resizes and waits for accessible content after each change.
Only receipts and logs are uploaded. This exercises the original utility
in isolation and gives no Desktop route coverage.

## NgZone scheduling

The separate `zone.test.mjs` probe uses a normal NgModule and calls
`provideZoneChangeDetection()`. The listener increments a plain field
asynchronously via a Promise and a timer. The test asserts Angular context
at startup and during those callbacks. An interval stays active until the
component is destroyed. In memory the test verifies the installed patches,
the event task type, widget identity across two clicks while Angular has
pending work, and one component destruction. It waits for the rendered
state and the native frame separately from ApplicationRef.whenStable().
The X11 test verifies two rendered count changes and a clean process exit.
The probe runs against the
Desktop profile (Angular 21.2.20, zone.js 0.15.1) and against the TodoMVC
profile (21.2.11, 0.16.1, event coalescing enabled). This synthetic probe
measures scheduling and direct host timers. The fixture keeps a long timeout
alive across both clicks. Teardown has to cancel it for the process to exit.
Separate processes check an early rejected bootstrap with a live interval
and a throwing destroy handler. Each process must exit on its own. The
Desktop inspection checks the two idle timer call sites without running
any client code. No application feature coverage is inferred from the probe.

The independent probe observes native window sizes through a direct listener
and an Angular HostListener. In memory it checks deduplication, removal during
dispatch, self-removal, one-shot subscriptions, abort and late events after
close. The clean Ubuntu X11 job asks the window manager to grow and shrink
the window. It compares listener counts and the direction of changes in
logical bounds through AT-SPI before driving the button. The Desktop inspector
reports which emitted dimension reads and subscriptions qualify for linking.
It keeps unsupported queries such as getComputedStyle in the report.

The same probe checks mouse subscriptions, handler replacement and removal,
passive listeners and document key releases. The memory test distinguishes
window-relative text coordinates from control-local coordinates. It also
checks the target and propagation of a press on a text node. Under X11 two
offset clicks and Escape releases must update the five event counters.
The measured client displacement must match the X11 click displacement.

```sh
node ci/unchanged/timers.test.mjs out/desktop-tools
node ci/unchanged/zone.test.mjs out/desktop-tools
node ci/unchanged/zone.test.mjs out/workspace --elf --coalesce
mkdir -p out/workspace/receipts/zone
docker run --rm -v "$PWD/out/workspace/zone-native/application:/native:ro" \
  -v "$PWD/ci/unchanged:/ci:ro" -v "$PWD/out/workspace/receipts/zone:/receipts" \
  ubuntu:24.04 bash /ci/gtk.sh zone
```
