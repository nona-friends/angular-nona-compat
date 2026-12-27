# angular-nona-compat v0.2.0

Build a standalone Angular application as a native Linux executable with
[Nona v0.38.0](https://github.com/nona-friends/nona/releases/tag/v0.38.0)
and GTK 4. Angular AOT compiles the TypeScript and templates. At runtime
Angular owns the components, signals, dependency injection and change
detection. A custom `RendererFactory2` and `Renderer2` update a logical
tree and reuse native `nona:gui` widgets. The ELF runs without Node.js,
Electron, Chromium, a WebView or a browser DOM.

This preview targets Ubuntu 24.04 x86-64 with GTK 4.14+. To run the
ticket desk without a build, see [System requirements](SYSTEM-REQUIREMENTS.md).
For the exact scope of recorded runs, see the source checkout's
[verification report](https://github.com/nona-friends/angular-nona-compat/blob/v0.2.0/REPORT.md).

## Changes since v0.1.0

- Import typed standalone controls directly. The example below needs
  neither a marker directive in the application nor `CUSTOM_ELEMENTS_SCHEMA`.
- Compile local libraries with `--workspace`, link partial Angular packages,
  and opt into rejecting `@angular/platform-browser` with `--no-platform-browser`.
- Use masked and multiline fields, checkboxes, single selects, form
  submission, keyboard events, initial focus and a scrollable viewport.
- Register removable window shortcuts and inject a write-only clipboard.
  The [Taiga UI example](#taiga-ui-settings-preview) shows the narrower
  integration available for third-party components.

To upgrade a v0.1.0 project, install the new local archive, keep the
matching compiler versions and rebuild from source. Remove marker
directives or raw custom-element declarations only where the typed
components now supply that behavior. A typed `n-input` contains an inner
entry. Use its `value` model and `valueChange` output for edits.

## Build a search window

Use Node.js 22.22.3 and npm for the build. The archive contains the
builder, renderer source and pinned compiler manifests. You can use a
downloaded `angular-nona-compat-0.2.0.tgz` or create it with `npm pack`
in this checkout. No registry publication is required.

The following commands start in a fresh consumer directory containing
the archive. Extract one matching manifest and lockfile before installing.
Keep the updated `package-lock.json` and the archive together for `npm ci`.

```sh
tar -xzf angular-nona-compat-0.2.0.tgz --strip-components=3 \
  package/matrix/18/package.json package/matrix/18/package-lock.json
npm install ./angular-nona-compat-0.2.0.tgz
mkdir src
```

For another major, replace `18` in both paths and in the build commands.
For an existing application, merge the exact dependency versions into
its manifest instead of extracting over existing files. The CLI checks
the installed versions against the selected row.

Save this entry as `src/main.ts`.

```ts
import { Component, computed, signal } from '@angular/core';
import { NButton, NColumn, NInput, NRow, NText, openNative } from 'angular-nona-compat';

declare const process: {
  getBuiltinModule(name: 'nona:gui'): Parameters<typeof openNative>[0];
};

@Component({
  selector: 'app-search',
  standalone: true,
  imports: [NColumn, NRow, NInput, NButton, NText],
  templateUrl: './search.html',
})
class Search {
  readonly query = signal('');
  readonly rows = computed(() => ['Сервер', 'Генератор'].filter(name =>
    name.toLowerCase().includes(this.query().trim().toLowerCase())));
}

void openNative(process.getBuiltinModule('nona:gui'), Search, 'app-search', {
  title: 'Search', width: 560, height: 360, scroll: { minWidth: 420 },
});
```

Save the template as `src/search.html`.

```html
<n-column [gap]="10" [padding]="16">
  <n-row [gap]="8">
    <n-input autofocus placeholder="Search" [(value)]="query" />
    <n-button [disabled]="!query()" (click)="query.set('')">Clear</n-button>
  </n-row>
  @for (name of rows(); track name) {
    <n-text>{{ name }}</n-text>
  } @empty {
    <n-text>No matches</n-text>
  }
</n-column>
```

Build a JavaScript bundle for inspection or compile directly to an ELF on
Linux x64. The ELF command runs the bundling step itself. Run `./app`
in a graphical session. Type `ген` to leave one row, then click Clear.

```sh
npx --no-install angular-nona-build 18 src main.ts bundle.js --no-platform-browser
npx --no-install angular-nona-build 18 src main.ts app --no-platform-browser --elf
./app
```

The entry calls Nona's built-in `nona:gui` module. Running this bundle
with Node alone cannot open the native window. Before shipping an ELF,
include the [required notices](SYSTEM-REQUIREMENTS.md#distribution).

## Compiler and workspace options

```text
angular-nona-build <major> <source-dir> <entry.ts> <output> [--workspace] [--compact] [--no-platform-browser] [--elf]
```

Run the CLI from the consumer project root. Give it a dedicated source
directory, with the entry file directly inside it. The builder copies
that directory into a temporary project, reserves `compat/` there and
compiles all its TypeScript files with full AOT and `strictTemplates`.
Keep symlinks, unrelated test sources and `node_modules` outside that
directory. The Angular linker processes partial library declarations
before esbuild bundles the emitted JavaScript.

| Flag | Effect |
| --- | --- |
| `--workspace` | Read `compilerOptions.paths` and `baseUrl` from the source directory's `tsconfig.json`. Use Bundler resolution for ngc and map imports to emitted JavaScript for esbuild. |
| `--compact` | Remove bundle whitespace while preserving identifier names and leaving syntax minification disabled. |
| `--no-platform-browser` | Reject runtime imports of `@angular/platform-browser` and its subpaths, including imports in dependencies. |
| `--elf` | Download and checksum the pinned Linux x64 SDK, compile the bundle and write an executable to the output path. |

For example, to import `@app/data` from `src/lib/data.ts`, save the
following as `src/tsconfig.json` and add `--workspace` to either command.

```json
{
  "compilerOptions": {
    "baseUrl": ".",
    "paths": { "@app/*": ["lib/*"] }
  }
}
```

```sh
npx --no-install angular-nona-build 18 src main.ts app --workspace --no-platform-browser --elf
```

Use relative targets within the source directory. The compat package
name is reserved. Define the mappings directly in this file. The builder
does not merge an Angular CLI workspace, inherited configs or arbitrary
compiler settings. The selected matrix row supplies the remaining settings.

The browser dependency check runs after TypeScript erases type-only
imports. It also inspects resolved bundle inputs. A rejected dependency
leaves the previous output untouched. All builds reject the Angular JIT
compiler, `platform-browser-dynamic`, `platform-server` and Zone.js in
the runtime bundle. An import check cannot detect every use of browser
globals. Exercise the actual ELF before distributing an application.

## Native components

| Standalone import | Template | Inputs and events |
| --- | --- | --- |
| `NColumn`, `NRow` | `n-column`, `n-row` | Project children vertically or horizontally. Set `gap`, `padding` and `width`. |
| `NText` | `n-text` | Project text. Set `width`, `height`, `padding`, `radius`, `fontSize`, `lineHeight`, `textAlign`, `color` and `background`. |
| `NButton` | `n-button` | Project a caption. Use `disabled`, `autofocus` and `(click)`. |
| `NInput` | `n-input` | Single-line string model with `[(value)]`, `placeholder`, `disabled`, `autofocus` and `focus()`. |

Use `[value]="query()"` and `(valueChange)="query.set($event)"` for
separate bindings. Programmatic writes do not echo a user edit. Nona
0.38 has no inline placeholder. `NInput` shows the hint below an empty
entry and uses it as the fallback accessible name.

Use `[width]="172"` for a fixed sidebar and `width="fill"` for its
resizable neighbor. `NativeWidth` accepts a number, `auto` or `fill`.
Sizes are finite logical pixels from 0 through 1,048,576. Font size
and line height must be positive. `NativeTextAlign` accepts `start`,
`center` and `end`. Colors use `#RRGGBB` or `#RRGGBBAA`. Clearing a
binding restores the default on the retained widget. Layout width
defaults to `auto`. Text defaults to fill width, 32 pixels high, 16 pixel
type and 19.2 pixel line height, aligned to the start, black on transparent
with zero padding and radius.

## Window, focus and updates

`const view = await openNative(gui, component, hostName, options, providers)`
opens one window. Match the host name to the component selector. The optional
fifth argument accepts Angular providers or a function that receives
the renderer and returns providers.

- `await view.app.whenStable()` waits for Angular scheduling.
  `await view.applied()` also waits for pending scene updates. Neither
  reports frame presentation. Nona applies individual element updates
  without an atomic transaction for the whole scene.
- Track stable IDs in `@for` to retain widgets during reorders. Moving
  an attached widget across containers can change focus or selection.
- Add `autofocus` to focus the first enabled candidate in tree order
  when the window opens or a group of controls mounts. A retained
  widget will not take focus when moved, enabled or rebound. Call
  `focus()` after `await view.applied()` to move focus explicitly.
- `[hidden]` releases native widgets and their subscriptions while
  keeping Angular instances and logical values. Showing the subtree
  creates new widgets and reconsiders autofocus. Static `hidden` hides
  even with the string value `"false"`. Use `null` to remove `[attr.hidden]`.
  Hiding a field does not erase its contents.
- Set `scroll: { minWidth: 720 }` to opt into a scrollable column.
  Wheel input moves the viewport. Focus uses the last layout to reveal
  the target. Replacing all direct children of the root resets scrolling.
  Call `view.scrollToStart()` when changing pages inside a retained host.
  Tab traversal into fully clipped controls is unverified.
- Closing the window or calling `view.close()` tears down Angular, the
  native scene and its window shortcuts. Use a single active application
  per process. Teardown calls Angular's `destroyPlatform()`.

## Forms and keyboard input

Use semantic containers, text headings, labels and component hosts.
Labels can wrap controls or use `for`. `aria-labelledby` resolves captions
in ID order and excludes editable values. Text-only headings expose a
native heading role. Disabling a `fieldset` disables descendants except
the contents of its first direct `legend`.

- Single-line `input` types `text`, `search`, `email`, `url`, `tel` and
  `number` use native entries. Validate and parse their text in the
  application. Use `type="password"` for masked input. Changing a
  retained input's native kind throws. Use separate `@if` branches
  even if a previous widget was hidden. Read-only single-line controls
  are disabled. A `textarea` uses the native text view's editable flag.
- For a checkbox bind `[checked]` and read `$any($event.target).checked`
  on `(change)`. For text, listen to `(input)` for committed edits.
- For a single `select` bind `[value]` or `[selectedIndex]` and read
  `$any($event.target).value` on `(change)`. Use direct `option`
  children, including those generated with `@for`. Hidden and disabled
  choices are omitted without renumbering the logical indices. A selected
  hidden option retains its value without a visible selection. Above 256
  available options, pages contain up to 254 choices plus navigation.
  Paging preserves selection and emits no form event. Labels allow 1,024
  UTF-8 bytes without NUL, record or unit separators. Multiple selection
  is unsupported.

Use a unique form ID for a separate action bar.

```html
<form id="details" (submit)="save()">
  <input aria-label="Name" [value]="name()" (input)="name.set($any($event.target).value)" />
</form>
<footer>
  <button type="submit" form="details" [disabled]="!name()">Save</button>
</footer>
```

The `form` attribute on an entry, `n-input` or submit button overrides its
enclosing form. For instance, an input outside the form can use
`<n-input form="details" placeholder="Search" />` or
`<input type="search" form="details" aria-label="Search">`. Set
`[attr.form]` to `null` to restore ancestry. Empty, missing or duplicate
target IDs cannot receive the submission. A click handler can call
`preventDefault()`. Changing owners during a click cancels submission.

Enter activates the first visible submitter for the entry's form in tree
order. A disabled first choice blocks Enter. With one visible entry and
no submitter, Enter submits the form directly. The count includes external
entries and excludes fields assigned to another form.

A connected `<form #form>` also accepts `form.requestSubmit()`.
This dispatches one logical submit with a null submitter. Passing
a submit button owned by the form sets `$event.submitter`. Another
form's button is an error. Hidden or disabled buttons, hidden or
detached forms and recursive calls on the same form are ignored.
Programmatic submission does not click a button. The application owns
validation, persistence and any network request. Browser form
serialization and navigation are outside this API.

Observe keys on focused controls with `(keydown.escape)` or
`(keyup.control.k)`. Matching includes modifiers. Events travel through
the logical tree after GTK handling, so they cannot cancel native
editing. Printable password keystrokes stay private. For commands that
must take precedence, register a window shortcut using a GDK key value
and modifier mask. For Ctrl+F, call `view.addShortcut(102, 4, focusSearch)`.
Keep the returned function and call it to unregister. Repeated removal
is safe. Nona 0.38 accepts up to 32 registrations per window.

## Clipboard

Inject `NATIVE_CLIPBOARD` into a component opened by `openNative`.
Use a user action to call the provider.

```ts
import { inject } from '@angular/core';
import { NATIVE_CLIPBOARD } from 'angular-nona-compat';

// Inside the component
private readonly clipboard = inject(NATIVE_CLIPBOARD);
copyLabel(label: string) { this.clipboard.writeText(label); }
```

`NativeClipboard.writeText` delegates to that window's
`writeClipboardText`. Calls before opening, during or after teardown,
or on an unsupported window throw. The API accepts primitive strings
up to 1,048,576 UTF-16 code units, including the empty string. NUL and
unpaired surrogates are rejected. There is no read operation, automatic
clearing or browser fallback. Other applications and clipboard managers
can retain copied text after the window closes.

## Runtime boundaries

The build uses private Angular bootstrap APIs and a named native host.
Use the [pinned compiler combinations](SYSTEM-REQUIREMENTS.md#build-tools).
Angular 22 can emit DOM instructions for directive-free templates. Keep
a matching component or directive in such templates. `NInput` includes
a directive on its inner entry. The Angular 22 adapter supplies a frozen
`{ head: null }` to Angular core for a style-host lookup.

The renderer maintains logical nodes for labels, form ownership, event
targets, focus and limited element traversal. `openNative` supplies
`NodeFilter` constants if absent. It does not install browser globals
such as `window` or `document`. The core example uses no `DOCUMENT`
provider. Library consumers may explicitly provide the renderer's
logical document. Class and style metadata do not implement a CSS
engine. Unsupported native elements, input kinds and operations such
as assigning `innerHTML` can throw. Arbitrary HTML, CSS layout, browser
libraries, SSR, hydration, Router integration, animation and HMR are
outside this preview.

## Reproduce the checks

The source checkout contains the examples, tests and workflows. Run
these commands from its root. Substitute another pinned
major and its exact Angular version together when repeating the probe.

```sh
npm ci --prefix matrix/18
node build.mjs 18
node out/18/probe.js
bash ci/build-elf.sh 18
sudo apt-get install debootstrap
bash ci/run-clean.sh 18 18.2.14
```

The first execution uses Node. The clean Ubuntu check uses a network-isolated
chroot for the compiled state and teardown probe. Its expected markers
are `Angular 18.2.14 rendered 0, 2, 4` and
`PASS 2/4 destroyed=1 listeners=0`. Neither execution tests a visible
GTK window. See [the GTK workflow](.github/workflows/native.yml) for
the separate counter and X11 input scenario.

```sh
node build.mjs 18 native
node native.test.mjs 18
node build.mjs 18 desk
node desk.test.mjs 18
node desk.test.mjs 18 scene
npm run test:consumer -- 18
bash ci/build-external-desk.sh bundle
```

The Node tests drive a logical tree and simulated native controls.
The installed consumer exercises package installation, offline reinstall,
template rebuilds and diagnostics. Omit `bundle` from the last command
on Linux x64 to build the ticket desk ELF at `out/18/probe`. The
consumer lockfile is retained at `out/receipts/consumer-lock.json`.
The desk uses 250 synthetic tickets, supports filtering, sorting, paging,
editing and undo, and discards data on exit. Press Ctrl+R to sort while
editing a search query.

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

## Taiga UI settings preview

The separate [settings example](consumer/taiga) combines Angular 18.2.14
and Taiga UI 4.76.0. It uses `TuiIslandDirective`, `TuiSwitch`,
`TuiTextfield`, the native `select[tuiSelect]` picker, `TuiButton`,
`TuiHint` and notifications from `TuiAlertService`. Angular reactive
forms and the library own the state. GTK draws the controls. Hints and
notifications appear inline. Positioned browser portals are unsupported.

This example explicitly provides `DOCUMENT` from `renderer.document`
and allows library imports from `@angular/common` and
`@angular/platform-browser`. Omit `--no-platform-browser` for this
example. The custom renderer still owns the window. These specific
components do not establish compatibility with the full library or
other Angular versions.

```sh
mkdir -p consumer/taiga/vendor
npm pack --pack-destination consumer/taiga/vendor
cd consumer/taiga
npm install --legacy-peer-deps --ignore-scripts
npx --no-install angular-nona-build 18 src probe.ts bundle.js
node probe.mjs
npx --no-install angular-nona-build 18 src probe.ts native --elf
./native
```

The logical probe reopens settings and checks saved values. The native
executable exercises a separate path. See [the Taiga workflow](.github/workflows/taiga.yml)
for its GTK input driver and [the specification](SPEC.md) for the package scope.
