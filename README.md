# angular-nona-compat

An experimental Angular renderer for [Nona](https://github.com/40oleg/nona).
The target is Ubuntu 24.04 x86-64 with GTK 4.14 or later, using the published
[Nona v0.38.0 SDK](https://github.com/40oleg/nona/releases/tag/v0.38.0).

The first checkpoint builds a normal standalone Angular component with an
external template, and exercises it through a logical tree. See [SPEC.md](SPEC.md)
for the acceptance criteria and [REPORT.md](REPORT.md) for verified results.

## Ticket workspace

### Build from a consumer project

Create a local package archive with `npm pack` in this checkout. For a fresh
consumer, copy the archive and the selected `matrix/<major>/package.json`
into a new directory. Install the archive and pinned compiler dependencies:

```sh
npm install ./angular-nona-compat-0.1.0.tgz
npx --no-install angular-nona-build 18 src main.ts bundle.js
# On Ubuntu 24.04 x64 with GTK 4:
npx --no-install angular-nona-build 18 src main.ts app --elf
./app
```

Use a standalone component, with the marker directive and
`CUSTOM_ELEMENTS_SCHEMA` from the native example, in your own source
directory. Import `openNative` from `angular-nona-compat` and bootstrap
your component with the GUI module and component selector. Keep the
consumer's package-lock.json. The CLI verifies the installed versions
against the matching matrix and uses the pinned Nona SDK checksum.

Run `npm run test:consumer -- 18` from this checkout to exercise package
installation, offline reinstall, template rebuild and AOT diagnostics.

Run `bash ci/build-external-desk.sh` to build the entire Angular ticket desk
from an installed package archive in a separate consumer project on Linux.
Use the `bundle` argument for an AOT JavaScript build without the Nona SDK.
Its consumer lockfile is retained at `out/receipts/consumer-lock.json`.

Run the standalone Angular application against the in-memory Renderer2.
This exercises AOT, dependency injection, signals, tracked views, projection
and editor inputs and outputs. The test drives rendered controls with 250
synthetic records, search, pagination, sorting, validation, editing, undo
and 100 editor cycles. Data lasts for the current session only.

```sh
npm ci --prefix matrix/18
node build.mjs 18 desk
node desk.test.mjs 18
```

Replace 18 in all three commands to test another pinned row. The desk
bundle exports `openDesk` for logical tests and `openNativeDesk` for
renderer-to-scene tests. The five pinned Angular majors have hosted small
ELF and GTK counter receipts. The native medium desk and installed
consumer ELF acceptance use Angular 18.2.14. See REPORT.md for the exact
commits, workflow links, limitations and comparative responsiveness observations.

The supported native elements include rows, columns, text, buttons and
entries. The adapter uses normal Angular inputs, events and value bindings
to control them. Tracked row reordering within the same container preserves
native control identity. Moving an already-attached control between different
containers is outside the supported preview. `ApplicationRef.whenStable()`
observes Angular scheduling. `await native.applied()` additionally waits for
the retained scene adapter's Element updates, but does not assert that a
frame has been presented. Nona v0.38.0 applies individual Element updates;
a single atomic transaction for the whole scene is unavailable.
Use Ctrl+R in the desk to sort without leaving the active entry.

## Reproduce the first checkpoint

Use Node 22.22.3 for the build. Each matrix row pins Angular core, its matching
AOT compiler, and TypeScript. Example for Angular 18 on Ubuntu 24.04:

```sh
npm ci --prefix matrix/18
node build.mjs 18
node out/18/probe.js
bash ci/build-elf.sh 18
sudo apt-get install debootstrap
bash ci/run-clean.sh 18 18.2.14
```

The workflow runs the same probe for each major and records process results,
bundle input list, ELF metadata, shared libraries and SHA-256 when available.
