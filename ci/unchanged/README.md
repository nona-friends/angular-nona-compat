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
node ci/unchanged/styles.test.mjs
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
./node_modules/.bin/angular-nona-inspect client build --project desktop --tsconfig apps/desktop/tsconfig.renderer.json --style-plan ../../ci/unchanged/desktop-styles.json
```

Only three JSON files are uploaded. receipt.json records input and output
fingerprints, package integrity, compiler versions and exit status.
build/inspection.json lists partial libraries, external imports and free
host references in application JS. Angular Linker transforms partial libraries
in memory. The JS inventory keeps platform, binary and stylesheet imports
external. A separate processing step follows the two stylesheet imports
from the original ngc entry and scans all configured Tailwind content in
the checkout. build/styles.json records hashes, origins and warnings. The
driver verifies generated selectors and CSS hashes without uploading the
generated CSS. An independent Angular workspace exercises the installed
native linker and computed colors, text size and padding in memory.
The Desktop check does not test native linking, launch or routes.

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
docker run --rm -v "$PWD/out/workspace/native/application:/native:ro" \
  -v "$PWD/ci/unchanged:/ci:ro" -v "$PWD/out/workspace/receipts:/receipts" \
  ubuntu:24.04 bash /ci/gtk.sh
```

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
Separate processes cover bootstrap rejection, window construction failure,
native close, and public Angular module and application destruction. A component
constructor or an environment provider factory can register a throwing
application listener. The exception must still reach the caller. The native
window must close and release listeners even if Angular stops running hooks.
A successful component destroy hook schedules a second long timeout. Each
process must exit on its own with no live application timers.
The resize probe compares all emitted application modules with an ordinary
ngc build before linking. The input files and directory listing must stay
unchanged. The independent component reads the initial size and registers a
bound resize handler inside a window availability check. Its count must match
the direct handler count plus the initial call on both native resizes.
Desktop inspection checks the guard and listener in the emitted dialog
service. This does not execute dialog positioning or exercise an overlay.

Desktop inspection checks the unqualified menu timer and both window idle
timer calls in the emitted application component. The probe does not execute
the Desktop component or count any application scenario as passed.

The independent probe observes native window sizes through a direct listener
and an Angular HostListener. In memory it checks deduplication, removal during
dispatch, self-removal, one-shot subscriptions, abort and late events after
close. The clean Ubuntu X11 job asks the window manager to grow and shrink
the window. It compares listener counts and the direction of changes in
logical bounds through AT-SPI before driving the button. The Desktop inspector
reports which emitted dimension reads and subscriptions qualify for linking.
It keeps unsupported queries such as getComputedStyle in the report.

```sh
node ci/unchanged/timers.test.mjs out/desktop-tools
node ci/unchanged/zone.test.mjs out/desktop-tools
node ci/unchanged/zone.test.mjs out/workspace --elf --coalesce
mkdir -p out/workspace/receipts/zone
docker run --rm -v "$PWD/out/workspace/zone-native/application:/native:ro" \
  -v "$PWD/ci/unchanged:/ci:ro" -v "$PWD/out/workspace/receipts/zone:/receipts" \
  ubuntu:24.04 bash /ci/gtk.sh zone
```
