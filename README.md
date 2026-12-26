# angular-nona-compat

An experimental Angular renderer for [Nona](https://github.com/40oleg/nona).
The target is Ubuntu 24.04 x86-64 with GTK 4.14 or later, using the published
[Nona v0.38.0 SDK](https://github.com/40oleg/nona/releases/tag/v0.38.0).

The first checkpoint builds a normal standalone Angular component with an
external template, and exercises it through a logical tree. See [SPEC.md](SPEC.md)
for the acceptance criteria and [REPORT.md](REPORT.md) for verified results.

## Desktop vault consumer

The [Bitwarden Desktop port](consumer/bitwarden/README.md) exercises Angular
workspace imports, standalone library components, protected and multiline
entries, and form submission. The pinned Bitwarden SDK handles offline
profiles and optional V2 sessions with a disposable loopback fixture.
The new-device screen compiles Bitwarden's original form template with
Angular Reactive Forms. The native input sends committed text, so the
component provides `COMPOSITION_BUFFER_MODE` as `false`. This keeps the
default value accessor independent of browser user-agent detection.
In that fixture a single synthetic owner can create teams, manage encrypted
shared folders, transfer a vault item to an organization and import
records into a selected vault. Personal exports exclude organization records.
Two instances can exchange a synthetic text Send through the same loopback
service. The recipient uses the official SDK without signing into the vault.
Use synthetic values only.

For multi-library consumers, add `--workspace` to the build command.
The CLI reads `compilerOptions.paths` and `baseUrl` from the source directory's
`tsconfig.json`. Use relative paths within that directory. The CLI selects
Bundler resolution for ngc and maps workspace imports to emitted JavaScript
for esbuild. The remaining compiler options come from the pinned compat row.
For large generated JavaScript inputs, `--compact` removes whitespace from
the bundle without enabling identifier or syntax minification.

Pass `--no-platform-browser` to reject runtime imports of
`@angular/platform-browser`, including subpaths and imports in dependencies.
The check runs on the emitted JavaScript and the resolved bundle inputs.
A rejected dependency leaves an existing output file unchanged.
Type-only imports erased by TypeScript are outside this check. Test
runtime behavior separately for libraries that access DOM globals.
The Desktop consumer enables this option for every entry point.

The renderer supports semantic containers, labels, headings, custom component
hosts and submit events. A disabled `fieldset` disables the controls in it,
except for its first direct legend. Captions referenced by `aria-labelledby`
follow the ID order and exclude editable values. Text-only headings expose
the native heading role. Use separate Angular branches to switch an entry
between masked and visible states. Single-line readonly fields are disabled.
Multiline fields use the native text view's editable flag.

To write text from a user action, inject the clipboard provided by
`openNative` into the component.

```ts
import { inject } from '@angular/core';
import { NATIVE_CLIPBOARD } from 'angular-nona-compat';

// Inside the component
private readonly clipboard = inject(NATIVE_CLIPBOARD);
copyLabel(label: string) { this.clipboard.writeText(label); }
```

Each provider delegates to its open Nona window. The system clipboard
is shared with other applications. Writes before opening or during and
after teardown throw, as does a missing `Window.writeClipboardText`.
The API accepts primitive strings up to 1,048,576 UTF-16 code units,
including the empty string. NUL and unpaired surrogates are rejected.
There is no read operation, automatic clearing or browser fallback.
Warn users before copying sensitive text. Clipboard managers can keep it
after a window closes.

To put a navigation column beside resizable content, use a fixed width
for the first column and `fill` for the remaining space.

```html
<n-row width="fill" [gap]="16">
  <n-column [width]="172" [padding]="6">
    <button (click)="openSettings()">Settings</button>
  </n-column>
  <n-column width="fill">
    <label for="filter">Search</label>
    <input id="filter" type="search" />
  </n-column>
</n-row>
```

On `n-row` and `n-column`, the `width` property accepts a finite number
from 0 through 1,048,576 logical pixels, `auto` or `fill`. Use `[width]="172"`
for a numeric width in a typed template. The raw renderer also accepts a
literal `width="172"`. CSS units and percentages are rejected.
Set the binding to `null` or `undefined` to restore `auto` on the same
widget. Ordinary HTML containers keep their existing layout behavior.

For a tall form or a wide desktop view, opt in to Nona's scrollable column.
Choose a minimum content width in logical pixels. The window can then be
smaller than the form on either axis.

```ts
const view = await openNative(gui, App, 'my-app', {
  title: 'Workspace', width: 800, height: 600, scroll: {minWidth: 720},
});
// In the application's page change handler
view.scrollToStart();
```

Native wheel input moves the viewport. Focus requests use the last layout
to bring the control into view. The scene reserves room for Nona's overlay
tracks and retains the viewport across ordinary binding changes. Replacing
every direct child of the root resets it. Call `scrollToStart()` when a
page changes inside a retained component. GTK controls Tab traversal.
Traversal into fully clipped controls still needs verification on GTK.
This API requires Nona's element bounds, viewport and scrollTo support.

Use `[hidden]="condition"` to remove a native subtree while retaining
its Angular instances, bindings and logical form values. The scene releases
the hidden widgets, focus and event subscriptions. It builds fresh widgets
from current values when shown again. Global Angular listeners remain
registered until unsubscription or component teardown. A static `hidden`
attribute hides an element regardless of its string value. To show it
using `[attr.hidden]`, bind `null`. Hiding a field does not clear its data.
Use a separate template branch to change the type of a password field,
even when the previous widget has already been removed by `[hidden]`.

An Angular template can call `form.requestSubmit()` on a connected
`<form #form (submit)="...">`. It dispatches a single logical submit
event with a null submitter. Supplying a submit button from that form
sets `$event.submitter`. Hidden or disabled buttons, hidden or detached forms and recursive
submissions are ignored. There is no synthetic click, browser validation,
navigation or network action. The application handles validation and
persistence. The same dispatch path handles GTK activation and Enter.

For a separate action bar, use a unique ID in the same native window.

```html
<form id="details" (submit)="save()">
  <input aria-label="Name" [value]="name()" (input)="name.set($any($event.target).value)" />
</form>
<footer>
  <button type="submit" form="details" [disabled]="!name()">Save</button>
</footer>
```

A submit button's `form` attribute overrides its enclosing form. Bind
`[attr.form]` to change the target or set it to `null` to restore ancestry.
An empty, missing or ambiguous target cannot receive a submission.
Click handlers can cancel activation with `preventDefault()`. Changing
the owner during a click cancels that submission. Enter in an enclosed
entry activates the first visible submitter in logical tree order. A
disabled first choice blocks Enter. Hidden buttons cannot cause an
implicit submission on their own. External editable inputs and browser
form serialization are outside this support.

For a single `select`, bind `[value]` or `[selectedIndex]` and read
`$any($event.target).value` on `(change)`. Direct `option` children can
come from `@for`. Disabled and hidden choices are omitted. The original
indices are preserved. An explicitly selected hidden option retains its
logical value without a visible selection. With more than 256 available
choices the GTK dropdown shows up to 254 choices plus navigation entries.
Changing pages preserves the selection without emitting form events.
Multiple selection is unsupported. Option labels are limited to 1,024
UTF-8 bytes and cannot contain NUL, record or unit separators.
Run `npm run test:consumer -- 21` to exercise a 300-choice standalone
component against a freshly installed package archive.

Use `(keydown.escape)` or `(keyup.control.k)` to observe navigation and
shortcut keys from focused controls. The event travels through the logical
tree. Matching includes the modifier keys. Printable keystrokes in password
widgets stay private. For ordinary entries and text views use `(input)`
for text, including input method edits. GTK owns Tab traversal and activation.
These delayed Angular events cannot cancel native editing. To consume a key
before default handling use the window shortcut API, for example
`app.addShortcut(102, 4, focusSearch)` for Ctrl+F. The returned function
unregisters the shortcut. Calling it again is safe, including after the
window closes. Closing also removes all remaining bindings. For a command
that applies only to an open editor, register it in an Angular effect.

```ts
effect(onCleanup => {
  if (editorOpen()) {
    onCleanup(app.addShortcut(102, 4, focusSearch));
  }
}, { injector: app.app.injector });
```

Use GDK key values and modifier masks. Nona 0.38 accepts up to 32
registrations per window. Releasing the binding when a view closes
restores native handling of that key in other views.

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

Keep the consumer's package-lock.json. The CLI verifies the installed
versions against the matching matrix and uses the pinned Nona SDK checksum.
When distributing an ELF, include Nona's [LICENSE](https://github.com/nona-friends/nona/blob/3a785121c27273241c9b92d2efe42c8dbde96958/LICENSE)
and [THIRD_PARTY_NOTICES.md](https://github.com/nona-friends/nona/blob/3a785121c27273241c9b92d2efe42c8dbde96958/THIRD_PARTY_NOTICES.md)
alongside the executable, plus the notices and sources required by the
application and its dependencies.

### Typed standalone controls

Import the components used by each template. The compiler checks their
bindings with `strictTemplates` and loads ordinary `templateUrl` files.
This small consumer needs neither an application marker directive nor a
custom schema. Save the entry as `src/main.ts`.

```ts
import { Component, computed, signal } from '@angular/core';
import { NButton, NColumn, NInput, NRow, NText, openNative } from 'angular-nona-compat';

declare const process: { getBuiltinModule(name: 'nona:gui'): any };

@Component({
  selector: 'app-search', standalone: true,
  imports: [NColumn, NRow, NText, NInput, NButton],
  templateUrl: './search.html',
})
class Search {
  readonly query = signal('');
  readonly rows = computed(() => ['Сервер', 'Генератор'].filter(name =>
    name.toLowerCase().includes(this.query().trim().toLowerCase())));
}

void openNative(process.getBuiltinModule('nona:gui'), Search, 'app-search');
```

Save its template beside it as `src/search.html`.

```html
<n-column [gap]="10" [padding]="16">
  <n-row [gap]="8">
    <n-input placeholder="Поиск" [(value)]="query" />
    <n-button [disabled]="!query()" (click)="query.set('')">Очистить</n-button>
  </n-row>
  @for (name of rows(); track name) {
    <n-text>{{ name }}</n-text>
  } @empty {
    <n-text>Ничего не найдено</n-text>
  }
</n-column>
```

`NInput` has a string model. Use `[(value)]` with a writable signal or
`[value]="query()"` and `(valueChange)="query.set($event)"`. A programmatic
write updates the retained entry without emitting an edit. The entry
exposes `focus()` and accepts `[disabled]`. Nona 0.38 lacks an inline
placeholder property. The typed control displays the hint below an empty
entry and uses it as the fallback accessible name. The hint never enters
the editable value. Use a normal masked input for passwords.

Add `autofocus` to an `NInput`, an `NButton` or a native form control
to focus it when its widget first appears. The renderer picks the first
enabled candidate in tree order once the new widgets belong to the
window. A hidden subtree gets new widgets when it becomes visible.
Moving a retained row, enabling a field or changing an existing binding
leaves the user's focus alone. Call `focus()` after `await app.applied()`
to move focus explicitly.

`NText` takes native numeric inputs for width, height, padding, radius,
font size (`fontSize`) and line spacing (`lineHeight`). Width also accepts
`auto` and `fill`. Use `textAlign="center"`, `start` or `end` and provide
`color` and `background` in `#RRGGBB` or `#RRGGBBAA` form. A cleared input
restores that property on the same widget. Text defaults to fill width,
32 pixels high, 16 pixel type, 19.2 pixel line height, start alignment,
black on transparent and zero padding and radius.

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

## Native Taiga UI settings preview (issue #14)

The external consumer in `consumer/taiga` uses Angular 18.2.14 and real Taiga UI 4.76.0 directives/components (`TuiIslandDirective`, `TuiSwitch`, `TuiTextfield`, the native `select[tuiSelect]` picker, `TuiButton`, `TuiHint`, and `TuiNotification` fed by `TuiAlertService`). The consumer builder runs Angular Linker over partial declarations before bundling. The application is still bootstrapped by the custom native Renderer2 and uses no browser engine or runtime JIT. `@angular/common` and tokens from platform-browser may be linked as library dependencies.

This preview supplies a bounded logical document through DI, logical element metadata and event targets, native focus events, native dropdown selection and Angular reactive forms. Class/style metadata is retained; arbitrary CSS, browser layout and Taiga portal overlays are not implemented. The host uses GTK control appearance. The Museum migration selects Taiga 4's own native picker instead of the legacy portal dropdown. Taiga `TuiHint` hover and `TuiAlertService` notifications use their real library state and native inline presentation (not browser-positioned portals). Arbitrary positioned overlays and Windows/macOS GUI remain outside this increment.

Build and exercise the installed consumer on Linux:

```sh
mkdir -p consumer/taiga/vendor
npm pack --pack-destination consumer/taiga/vendor
cd consumer/taiga
npm install --legacy-peer-deps --ignore-scripts
node node_modules/angular-nona-compat/consumer-cli.mjs 18 src probe.ts bundle.js
node probe.mjs
node node_modules/angular-nona-compat/consumer-cli.mjs 18 src probe.ts native --elf
```

The separate pull request workflow runs the actual GTK binary and exercises its accessible controls using X11/Xvfb. The logical test also reopens the settings and checks the saved values.
