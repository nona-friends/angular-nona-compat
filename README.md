# angular-nona-compat v0.3.0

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
[verification report](https://github.com/nona-friends/angular-nona-compat/blob/v0.3.0/REPORT.md).

## Build an existing Angular workspace (experimental, unreleased)

Use a separate directory for the toolchain. The workspace keeps its original
`src/main.ts`, ordinary HTML, component and global CSS, package manifest,
lockfile and TypeScript configuration. No compat import or special control is
required. The preview targets trusted npm projects using Angular 18–22.
Install the packed development archive, the project's locked build
dependencies, esbuild and @babel/core in the external directory. Match
@angular/common and @angular/platform-browser to the exact core version.
Use a new output folder on each run.

```sh
./node_modules/.bin/angular-nona ../application native --elf
./native/application
```

With `angular.json`, the CLI uses the configured application entry.
For a project built with ngc and a custom bundler **without** angular.json,
pass the project's existing TypeScript entry, for example
`./node_modules/.bin/angular-nona ../application native --entry src/main.ts --elf`.
The default configuration in that case is `tsconfig.json`. Use `--tsconfig`
to specify a different file. The native build does not execute arbitrary
bundler code or infer omitted build steps. See the
[browser and native comparison](ci/unchanged/README.md#angular-1822).

On Linux x86-64, `--elf` downloads the pinned Nona 0.38.0 compiler, verifies
its SHA-256 and produces the executable. Omitting the flag stops after linking
`application.js` for Nona. The CLI writes the inspection report and a separate
`native.json` with inputs, linked modules, skipped scripts and hashes. Neither
report certifies execution. In `inspection.json`, `nativeLink` describes the
JavaScript link and `elfBuild` tracks the subsequent Nona compilation. A failure
of the latter leaves the successful JS link visible. See the
[reproducible TodoMVC check](ci/unchanged/README.md#todomvc).

If the host check after AOT finds unresolved imports or global operations,
`angular-nona` exits with code 2. It prints up to 20 diagnostics, prioritizing
the entry module. `requirements.json` lists every site rejected by this
check, including those in transitive modules. The build stops before creating
the native bridge, bundle or executable. Other build failures still exit
with a separate error. A clean host check alone cannot establish runtime support.

Add `--source-locations` to request external source maps from ngc in the
toolchain output. For unresolved globals the report retains the AOT position
and adds a one-based source position only for an exact mapping inside the
workspace. Unmapped sites use the emitted location. Imports identify their
module and specifier. Source maps change the debug output of ngc, including
the sourceMappingURL comment. Leave the flag off for byte comparisons with
an ordinary build that disables maps.

The native linker resolves the normal platform-browser import to a small
adapter for standalone bootstrap, one-root NgModule bootstrap, title and
local navigation. Angular core still owns component creation, DI, views,
forms, routing and scheduling. Runtime imports of platform-browser, the JIT
compiler and Electron are rejected. The logical tree supplies
focus, form ownership, event targets and limited traversal for controls.
The runtime exposes four NodeFilter constants, without a global window or
document. A per-window history stack has no OS back-button integration.

Projects using synchronous `BrowserAnimationsModule` can try the
[opacity transition check](ci/unchanged/README.md#angular-animation-triggers)
with Angular **21.2.20** and matching locked `@angular/animations`. This
experimental path links Angular's trigger engine and plays opacity keyframes
on individual text elements. It requires explicit values. Transforms, automatic
style measurement, animation of a group of controls, Web Animations and the
asynchronous provider are outside this preview.

For existing projects the linker can bind static imports and literal
`require()` calls for `buffer`, `events`, `path`, `stream`, `url` and `util`.
Both `events` and `node:events`, for example, resolve to one module in
Nona 0.38.0. The compiler links these implementations into the executable.
Node.js is only a build dependency. The package name `buffer/` still
selects the npm package. Local TypeScript aliases take precedence over a
built-in when TypeScript resolves them to a file in the application.

See `inspection.json` for candidate bindings and `native.json` for the
module, syntax, specifier and binding seen during native linking. Support
is limited to the APIs that Nona implements. Path operations follow the
target OS. The linker does not interpret arbitrary webpack fallbacks.
Unsupported built-ins, dynamic built-in imports, indirect `require` and
unresolved loading at runtime are outside this preview. Use the diagnostics
only with trusted projects. See the
[tested operations](ci/unchanged/README.md#native-built-in-modules).

The native path takes the default build configuration. File replacements,
arbitrary bundler plugins, page scripts, SSR, shell markup outside the root
component, asset copying and full CSS layout are outside this preview.
Only named global scripts can be omitted with repeated `--skip-script path`.
The CLI reports script omissions. Zoneless scheduling uses Angular's
experimental provider on 18–19, stable provider on 20, and defaults on
21–22. Older NgModule roots need BrowserModule to supply native providers.
Angular 22 receives a frozen internal style host reference with only
`head: null`. There is no global document or DOM provider.

The workspace preview loads Zone.js for a `zone.js` polyfill in angular.json
or a static `import 'zone.js'`. Installing it alone leaves the bundle zoneless.
The external tools directory must match the application's lockfile.

| Angular | Accepted Zone.js pins | Scheduling when Zone.js loads |
| --- | --- | --- |
| 18 | 0.14.10 | Angular's NgZone by default |
| 19–20 | 0.15.1 | Angular's NgZone by default |
| 21–22 | 0.15.1 or 0.16.1 | Zoneless by default, NgZone with the app's `provideZoneChangeDetection()` |

Both standalone and NgModule roots use Angular's own scheduler. For 21–22
the NgModule adapter forwards `applicationProviders`. The preview rejects
other module bootstrap options. The [matrix checks](ci/unchanged/README.md#angular-1822)
use 0.14.10 on 18 and 0.15.1 on 19–22. The additional TodoMVC check uses
0.16.1 on 21. Version acceptance alone does not establish native coverage.

The renderer captures each listener's registration zone. Native Angular
listeners run as event tasks so Angular can coalesce events. The native
frame follows renderer mutations outside Angular's zone. A long-running
interval does not block opening the window or painting updates. Promise,
microtask and timer patches remain enabled. Browser patches for events,
XHR, observers, frames and custom elements are disabled before Zone loads.
Zone's common patches also wrap function and object stringification and
may wrap an existing host fetch. The adapter does not provide fetch.
Zone plug-ins, Node-specific patches and other polyfills are unsupported.

Direct calls to `setTimeout`, `clearTimeout`, `setInterval` and
`clearInterval` in emitted application modules use a shared native timer
pool. Unqualified calls and direct calls on `window` or `globalThis` work
with function callbacks, additional arguments and numeric IDs. The linker
uses lexical bindings and keeps the original AOT files. No `window` object
is installed. String callbacks and a browser-specific callback receiver
are unsupported. Known indirect timer references, detached global receivers
and computed access to unknown globals stop the build. Dependencies keep
their own timer calls. One application owns the pool per bundle. It drains
when the window closes, the application is destroyed or bootstrap rejects.
This does not cover unrelated top-level exceptions before bootstrap.
The `timerCalls` arrays in the inspection and build reports list locations
in emitted JS. Inspection alone does not run these calls.

The linker accepts ordinary Angular value providers of the form
`{provide: TOKEN, useValue: window}` or `{provide: TOKEN, useValue: document}`.
It requires a two-field literal and a token identifier imported from a
module or locally declared as a constant Angular `InjectionToken`. This
is a syntactic check. The linker cannot establish the type of an imported
token or validate arbitrary later uses of an injected value. See
`hostValueSites` and `navigatorSites` in `native.json` for the matched sites.

These references use the renderer's existing document and window event
targets. They share page classes and listener registrations with direct
calls, even before the Angular root mounts. No global browser objects are
installed. The injected page and body share the native event path. They
also accept bubbling click, input, change, focusin, focusout and submit
listeners. The event and style limits below still apply. Capture, drag
handlers on injected targets and HTML serialization are unsupported.
An injected reference does not provide a general DOM or browser services.

Direct reads of `navigator.userAgent` and `navigator.language`, including
the `window.navigator` spelling and direct string `indexOf` calls, use the
same read-only metadata. The agent is `Nona GTK Desktop`. The language
comes from the first nonempty runtime value of `LC_ALL`, `LC_MESSAGES` or
`LANG`. A language and optional region such as `ru_RU.UTF-8` become
`ru-RU`. C, POSIX and missing locales fall back to `en-US`. Locale modifiers
and unsupported formats raise an error when the language is read.

The workspace runtime also forwards native window size changes to Angular
`@HostListener('window:resize')` and direct `window.addEventListener('resize', fn)`
subscriptions. Read `window.innerWidth` and `window.innerHeight` in logical
pixels. Dimensions start at the requested size until GTK reports its first
allocation. Repeated allocations of the same size do not dispatch resize.
Direct function listeners support removal, `once` and cancellation by
`AbortSignal`. The event has a logical window target and is non-cancelable.
The linker requires literal names for direct event subscriptions. See
`viewportSites` in native.json for the linked resize and dimension references.

For RxJS, import `fromEvent` by name from `rxjs` (renaming the import is
fine). The external linker recognizes calls such as
`fromEvent(window, 'resize')` and `fromEvent(document, 'keyup')`. It checks
the resolved package and local binding, then binds only the first argument
to the renderer's event target. RxJS owns subscription and cleanup.
Angular's `toSignal` and `takeUntilDestroyed` work with the same stream.
See `eventSites` entries with `rxjs: true` in `native.json`.

Use exactly two arguments and a literal event name. Window and document
support `mousedown`, `mouseup`, `keydown` and `keyup`. Window also supports
`resize`, `focus`, `blur` and `scroll`. A scroll stream requests a scrollable
surface at link time. Dynamic names, options, capture, result selectors
and pointer events on these global targets remain unresolved.

CSS `@media` rules and direct `window.matchMedia(query)` calls share the
same content dimensions. Supported conditions include width and height in
pixels, their min/max variants, orientation, screen, all and print (inactive).
Combine conditions with `and`, comma lists and nested media rules. Crossing
a CSS boundary can update a native frame without a component state change.
An unsupported CSS condition produces a diagnostic for its whole rule.

The linker recognizes literal queries, numeric template slots such as
`(min-width: ${size}px)` and direct const bindings to these forms. The
two `typeof window` tests paired with `window.matchMedia` in an if guard
are scoped to this capability. No global window or matchMedia is installed.
See `mediaSites` for the transformed references. A list exposes `matches`,
its input query string as `media`, a change handler and removable change
listeners. Only transitions issue a change event. Preference, pointer and
device queries, arbitrary dynamic query strings and detached API references
remain unsupported. The compiler reports unresolved calls and the runtime
checks interpolated dimensions again.

For a root font measurement, the native linker accepts the read
`getComputedStyle(document.documentElement).fontSize` and its
`window.getComputedStyle` form. It also recognizes a `typeof document`
conditional specifically guarding that read, optionally with `parseFloat`
and a literal fallback. The read returns a pixel string. See `styleSites`
in native.json. Only the scalar is exposed. Other fields, receivers,
method aliases, writes and general document checks stay unresolved.

The same CSS calculation drives the read and native `rem` lengths. The
initial root size is 16 CSS pixels. On `html` or `:root` a size in `em`,
`rem` or percent uses that initial size. Global styles are available before
bootstrap. Media changes take effect before resize callbacks. The host
inherits page typography but its own size and body rules do not redefine
the root. This covers the native selector and length subset. There is
no browser style object or general layout measurement API.

Direct calls to `document.body.classList` and
`document.documentElement.classList` support `add`, `remove`, `toggle`
and `contains`. The linker records these calls in `styleSites`. The
stylesheet engine keeps separate class sets for the page, body and Angular
host. A class set before bootstrap affects the first frame. Later changes
schedule a repaint even without an Angular binding update. No new element
or parent appears in queries or the application tree. The injected values
described above share the same class lists. The direct binding does not
follow aliases or support arbitrary access to either page element.

On a scrolling workspace surface, `overflow: hidden` on the page or body
holds the current offset during native input. Explicit reveal requests can
still move it. Nona 0.38 reports movement after input, so a native frame
can move briefly before correction. The application receives the corrected
offset. This covers the root viewport only. It does not create scrolling
containers for arbitrary elements, remove scrollbar tracks or implement
a dialog overlay.

For `mousedown`, `mouseup`, `keydown` and `keyup`, the linker connects direct
`window` and `document` listener calls to the same event path as Angular.
It also handles direct reads and assignments of `window.onmousedown` and
`window.onmouseup`. See `eventSites` in native.json. Mouse input includes
the three standard buttons, modifiers and client coordinates. A press on a
text node targets its enclosing element. Focused controls forward navigation
and function keys and a subset of ASCII keys. Editable fields use the input
event for text. Password fields never forward printable key values.
Passive listeners cannot cancel events. Logical cancellation does not undo
a GTK action. Capture, arbitrary EventTarget methods, feature tests on a
global window, browser layout queries and file drops remain unsupported.

The experimental Linux option `angular-nona … --gtk-reject-drops` handles
one narrower use case. The original entry must end in two unconditional,
adjacent calls of this form, in this order.

```ts
document.addEventListener("dragover", event => event.preventDefault());
document.addEventListener("drop", event => event.preventDefault());
```

Without the flag these sites still block linking. With it, the external
linker converts both calls into a single lifetime policy after AOT and
records the sites in `native.json`. Options, conditional calls, other
handler bodies and callbacks reading data stay unsupported. A registered
renderer or element drag handler conflicts with this policy. No browser
events, files or data transfer objects are synthesized.

This path uses `nona:ffi` with GTK 4, GObject and GIO. It requires exactly
one GTK toplevel at attach time. It clears the allowed actions on
[synchronous](https://docs.gtk.org/gtk4/method.DropTarget.set_actions.html)
and [asynchronous](https://docs.gtk.org/gtk4/method.DropTargetAsync.set_actions.html)
drop targets and sets their [propagation phase](https://docs.gtk.org/gtk4/enum.PropagationPhase.html)
to NONE, verifies both settings and repeats the check after structural
changes, resize, scale and viewport updates. A failed refresh closes the
window. [Observing controllers](https://docs.gtk.org/gtk4/method.Widget.observe_controllers.html)
adds work on those passes. Do not rely on this for other windows,
controllers added outside the renderer or general drag-and-drop support.
See the [X11 check](ci/unchanged/README.md#gtk-drop-rejection) for the
scope of the experiment.

The external linker can resolve direct `document.getElementById(id)`
calls and `document.activeElement` reads against the attached renderer
tree. The first matching element in current tree order wins. With no
focused control, the root host represents the active surface. A returned
node is a renderer handle and supports only operations the renderer
implements.

Window activity and control focus are independent. Direct calls to
`document.hasFocus()` return false until the first native activation.
GTK activation changes update this value before calling `window` focus
or blur listeners. Changing fields emits local `focus` and `blur` events.
Only `focusin` and `focusout` bubble to ancestors.

The linker recognizes `document.activeElement === document.body`, its
strict inverse and reversed operands. It also recognizes the literal
`[document.documentElement, document.body, null].includes(document.activeElement)`
in any array order. These tests check for the absence of a connected,
visible focus target, including after removal. They do not expose a global
document, a mutable body or the document element. Dynamic keys and aliases
of these globals remain unsupported.

Direct `document.querySelector(selector)` and `document.querySelectorAll(selector)`
calls search the mounted Angular host and its descendants. Calling the
corresponding methods on an element searches its descendants only. Selector
lists use the supported CSS subset and return each match once in tree order.
Unsupported selectors raise an error. The all-results query takes a static
snapshot with indexed reads, `length`, `item(index)` and iteration. A saved
snapshot retains the original handles across a tracked move or removal.
This provides no browser globals, DOM constructors or live collections.

Use `document.querySelector<HTMLInputElement>("section input")?.select()`
or call `select()` on a field reference. The renderer queues focus and
selection until the next frame so that the latest bound value has reached
the widget. A later focus request supersedes an earlier selection. Detached,
hidden and disabled fields cannot take focus. Supported single-line inputs
are text (including omitted type), search, URL and telephone. Passwords,
multiline controls, selection offsets, document selection and clipboard
access are outside this operation.

The linker lists possible zero-argument `.select()` calls in `selectSites`.
This is a syntactic inventory. A method on an unrelated object retains
its implementation. Bundles with candidates include a Linux GTK 4 FFI
binding that selects the focused text field without reading its contents.
Nona 0.38 orders ordinary GTK entries in layout order. The binding compares
the number of entries and the focused entry's position against the current
frame. A mismatch cancels selection. Check this ordering again when changing
the native SDK.

In application code, the linker recognizes direct `instanceof` tests against
unbound `Node`, `Element`, `HTMLElement` and the HTML constructors for inputs,
buttons, forms, labels, selects, text areas, anchors, spans and divs. These
tests check the retained node's identity, kind and tag. Text and comment
nodes satisfy only the Node check. Local bindings keep their normal meaning.
Aliasing a browser constructor, constructing a DOM object and reading its
prototype remain unsupported. The linker records each test in `treeSites`.
Element handles support `matches()` and `closest()` with the same selector
subset. The latter checks the element itself and then its ancestors. See the
[settings search exercise](ci/unchanged/README.md#event-target-types).

On a renderer handle, `offsetWidth` and `offsetHeight` read the rounded
bounds of the element's own widget from the most recent native layout.
Wait for that frame before measuring updates. A read never forces a layout.
Detached elements and elements without a published box return zero,
including inline spans drawn as part of a larger text node. Native bounds
exclude browser-specific metrics such as scrollbars and CSS box fragments.

A call to `scrollIntoView` or a direct registration of a window scroll
handler in the emitted application requests a single native scrolling
surface. The linker inventories method calls in `scrollSites` without
changing the receiving object. A method name alone cannot prove a value
is a renderer node. Calls on other receivers may also enable the surface.
A call chained directly from an ID or selector lookup
requires one literal `block` option, one of `start`, `center`, `end` and
`nearest`. Native requests use the committed geometry after view updates.
The linker also checks optional calls emitted as null checks and temporary
variables by TypeScript for ES2016. The receiving expression and its argument
evaluation order are preserved.
Focus with `preventScroll` preserves this placement. A focusable plain row
uses the shared canvas and a logical focus target. GTK controls the focus
indicator. Nested scroll containers and smooth scrolling are unsupported.
Inline text without its own widget uses the containing text box.

The renderer forwards changed offsets through `window.onscroll` and direct
`window.addEventListener('scroll', fn)` registrations. Repeated viewport
notifications without motion are ignored. The logical window is the event
target. Angular's `ViewportScroller.getScrollPosition()` reads these
committed offsets. An Angular HostListener alone does not request the
surface. Browser layout measurement, anchor offsets and browser scroll
history are outside this adapter.

For code waiting for an Angular view to appear, the linker recognizes
a local `const` initialized by `new MutationObserver(() => ...)` when the
binding only observes `document.body` with `{childList:true, subtree:true}`
and optionally disconnects. The generated code subscribes to Renderer2
insertions and removals. Callbacks run once per pending batch and may
query the tree again. No browser observer or DOM global is installed.
Mutation records, attribute and character data tracking, other roots,
observer aliases and arbitrary callbacks are unsupported. See
`treeSites` in native.json for these transformations.

The style adapter handles a subset of selectors, component scoping, variables,
visibility, flex direction, spacing, text size, alignment and hex colors.
It reports unsupported selectors and rules. Unsupported properties or values
may have no effect. Native double-click recognition uses two primary clicks
within 400 ms and four logical pixels. Treat each upstream application as a
separate compatibility check. The Angular 18–22 results for the earlier
`angular-nona-build` command do not cover this new command.

### Global styles

The native build processes `angular.json` styles, then static side-effect
imports in the emitted entry module, then its top-level `require()` calls.
For example, an existing `import "./theme.css"` or `require("./main.scss")`
can stay in main.ts. Only relative side-effect imports of CSS, SCSS and Sass
are supported in the entry. CSS module values, lazy imports, styles imported
by dependencies, assets and general Angular CLI plug-ins remain unsupported.
The compiled stylesheet text goes to the renderer. The source tree and the
emitted files under `aot/` keep the original imports.

Install Sass for SCSS or indented Sass, plus PostCSS and postcss-import for
CSS imports in the external tools directory. Use the versions in the
application lock. Global Sass entries honor workspace-relative
`stylePreprocessorOptions.includePaths` before searching the external
node_modules. Plain CSS without imports needs no extra processor.
To process just the build inputs and inspect the output sheets, use

```sh
./node_modules/.bin/angular-nona-inspect ../application analysis --styles
```

The inspector writes `styles/0.css`, `styles/1.css` and so on. Both commands
record hashes, processing steps, emitted entry locations and warnings in
`styles.json`. Compilation does not establish visual parity. The renderer
still supports a subset of CSS. Component styles follow the AOT path.

For a trusted Tailwind 3 project, both commands accept
`--style-plan /path/to/plan.json` instead of automatic configuration
discovery. The plan lives outside the application and enables style processing.
Its `postcss` and `tailwind` keys name workspace-relative CommonJS files.
The `configs` object maps every selected configuration file, including
shared modules, to its SHA-256. List additional npm plugins used by those files
in `dependencies` to check their installed versions against the application
lock before loading the configuration. The tool does not infer arbitrary
JavaScript dependencies. See the [Desktop plan](ci/unchanged/desktop-styles.json).
Review the files before pinning their hashes. **This option runs JavaScript
with the build user's permissions.** Only use trusted inputs and dependencies.
Configuration hashes check identity and provide no isolation from that code.
The preview accepts a PostCSS plugin array and Tailwind content globs rooted
in the staged workspace. It runs this chain on global CSS entries. Sass
entries use Sass and expand any residual CSS imports with postcss-import.

### Public build flags and application version exposed through a preload

An Electron project may read build flags in its Angular entry point. Both
workspace commands accept an external `--preload-plan file.json` for a
reviewed subset of those reads. Keep the plan outside the client. Its
`entry` names a TypeScript preload relative to the workspace, `fields` lists
the exact exposed property paths, `defines` supplies public build strings,
and `sources` maps every reviewed file to its SHA-256 digest.
See the [example plan](ci/unchanged/desktop-preload.json). Use the same
public values as the original build. Never include secrets.

The resolver follows one direct `contextBridge.exposeInMainWorld` call
through relative imports and static object literals. It accepts a property
initialized by calling an imported, zero-argument function with one return
statement comparing a build string to a literal with `===` or `!==`.
An optional `"target": "linux-x64"` also enables a limited set of
platform flags. The compiler uses the requested platform even on a
different build host. It can follow direct platform comparisons and
zero-argument helpers, short-circuiting conditions only when the result is
known. The Windows Store indicator remains unknown. It can appear in a
local variable only if the result is independent of it. A switch on
`process.platform` may select an explicitly numbered TypeScript enum member.
The workspace TypeScript resolver must select the reviewed source files,
including enum re-exports. Missing, changed, ambiguous or unsupported
definitions fail the build. Do not use this plan for a different runtime
target.

Static flag reads become verified boolean or integer values during linking.
The original emitted files and client sources are unchanged. Inspection
reports source hashes, flag origins and qualifying reads.

For public Linux packaging predicates the optional `launch` section
of this plan lists the exact variable names per field. For example,

```json
{
  "launch": {
    "shell.flags.packaged": ["BUNDLE", "BUNDLE_NAME"]
  }
}
```

List the key in `fields` and pin the source of the predicate as usual.
The check must start with a matching platform guard. Combine direct
tests with `&&`. Supported tests are `"KEY" in process.env`,
`process.env.KEY != null` and `names.includes(process.env.KEY ?? "")`
with a reviewed constant string array. Review the source chain for
mutations, including in other modules. Extra or missing names,
dynamic lookups and unsupported checks fail the build. The linker
records the predicates without any build host values. A generated
module uses Nona's process environment once at startup. The application
receives only booleans. This does not validate the origin of a package.
Use only public packaging signals, never secrets or access decisions.

For an application that exposes its packaged version, list its method
in `fields` and add an `appVersion` object to the same plan. For example,

```json
{
  "field": "shell.info.release",
  "handler": "src/main.ts",
  "manifest": "src/package.json"
}
```

Pin the handler and the **packaged** manifest in `sources`. The manifest
must contain a fixed numeric three-part version, optionally with a
prerelease or build suffix. Check the original packaging configuration
and verify that it copies this manifest without overriding its version.

The method must be a zero-argument arrow returning a direct
`ipcRenderer.invoke` with one literal channel. The reviewed handler
module must register that same channel once at top level or directly
as the first statement in a class constructor. Its zero-argument arrow must only return
`app.getVersion()`. The linker replaces a direct call in emitted code
with `Promise.resolve` of the pinned version. Each call returns a fresh
promise. There is no Electron process, global bridge or preload execution.
This covers the asynchronous value only. It cannot reproduce transport
latency, event ordering relative to other IPC, handler failures or
runtime overrides. Review the selected startup path for registration
and lifetime of the handler before opting in.

Review the pinned source chain for side effects and mutations before use.
This option does not reproduce initialization side effects or analyze
arbitrary program behavior. Unreviewed sources and unsupported flag
expressions fail validation. Other uses of the exposed global, including
other calls, aliases, computed access and writes to a field, remain unresolved.
This is a build-time check for a trusted source chain. It cannot establish
the absence of mutations in arbitrary third-party code. Raw environment
values, storage and external services remain outside the adapter.

## Inspect an existing workspace (unreleased)

The development package adds `angular-nona-inspect` for **build-time analysis**.
Run it in a separate tools directory with the packed compat archive, esbuild,
@babel/core, the application's own Angular/TypeScript versions and its build
dependencies installed there. Keep those tools out of the application's
manifest. Use trusted local inputs and a fresh output folder.

```sh
./node_modules/.bin/angular-nona-inspect ../application analysis
```

The CLI reads angular.json and the npm lock. Select an application in a
multi-project workspace with `--project name`. Use `--tsconfig relative/file.json`
when the upstream build chooses a more specific renderer configuration.
The output folder name must be a single new directory under the tools directory.
The command copies the workspace excluding Git metadata, node_modules,
.angular and dist. It rejects symlinks, invokes the matching Angular compiler,
resolves aliases against emitted JS and runs Angular Linker on partial libraries.

Inspect `analysis/inspection.json` for free host references in participating
application JS and external imports across the graph. Locations refer to the
emitted files under `analysis/aot`. The graph includes modules before tree
shaking. The scan covers selected direct globals and can miss indirect access,
dynamic imports and host calls inside dependencies. It never runs the app.
Successful inspection does not imply native compatibility. The command
does not produce an executable. See the [Desktop integration check](ci/unchanged/README.md).

## Changes since v0.2.0

- Connect `n-input` to an Angular form with the optional value accessor.
- Compile a nested entry file and share aliases through local JSONC
  configuration files with `extends`.
- Press Enter in a field assigned to a separate form by ID. The same
  ownership rules now cover ordinary entries and typed `n-input`.

Rebuild from the new archive. A core-only project keeps its original
Angular dependencies. Projects that use catch-all path mappings should
replace them with explicit application prefixes.

## Features introduced in v0.2.0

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
downloaded `angular-nona-compat-0.3.0.tgz` or create it with `npm pack`
in this checkout. No registry publication is required.

The following commands start in a fresh consumer directory containing
the archive. Extract one matching manifest and lockfile before installing.
Keep the updated `package-lock.json` and the archive together for `npm ci`.

```sh
tar -xzf angular-nona-compat-0.3.0.tgz --strip-components=3 \
  package/matrix/18/package.json package/matrix/18/package-lock.json
npm install ./angular-nona-compat-0.3.0.tgz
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
directory and a relative entry such as `main.ts` or `apps/desktop/main.ts`.
Use a regular TypeScript file without `..` segments. Both entry forms
work with or without `--workspace`. The builder copies the directory
into a temporary project, reserves `compat/` there and
compiles all its TypeScript files with full AOT and `strictTemplates`.
Keep symlinks, unrelated test sources and `node_modules` outside that
directory. The Angular linker processes partial library declarations
before esbuild bundles the emitted JavaScript.

| Flag | Effect |
| --- | --- |
| `--workspace` | Read `compilerOptions.paths` and `baseUrl` from the source directory's `tsconfig.json` and its local parents. Use Bundler resolution for ngc and map imports to emitted JavaScript for esbuild. |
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

To share aliases, move this config to `src/config/base.json`, change
`baseUrl` to `".."` and put `{ "extends": "./config/base" }` in
`src/tsconfig.json`. An app can now import `@app/data` from a nested entry.

```sh
npx --no-install angular-nona-build 18 src apps/desktop/main.ts app --workspace --elf
```

The builder accepts JSON with comments and trailing commas. Each
`extends` reference starts with `./` or `../` relative to the file
that declares it. The `.json` suffix is optional. For an array of
parents, later parents take precedence. A child replaces each option
it sets, including the entire `paths` object. The effective `baseUrl`
resolves from its declaring file and supplies the base for alias targets.
Without it, targets resolve from the file declaring `paths`.

Keep configs, base directories and alias targets inside the source
directory. Cycles, package-based parents and aliases matching
`angular-nona-compat` or any of its subpaths are rejected. This includes
catch-all aliases such as `*`. The builder reads only these mappings.
It ignores plugins, file lists and other compiler options. The selected
matrix row supplies the remaining settings.

The browser dependency check runs after TypeScript erases type-only
imports. It also inspects resolved bundle inputs. A rejected dependency
leaves the previous output untouched. The legacy `angular-nona-build` command
rejects the Angular JIT compiler, `platform-browser-dynamic`, `platform-server`
and Zone.js in the runtime bundle. Only the external `angular-nona` command
supports the Zone.js paths above. An import check cannot detect every use of browser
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

## Angular Forms

For a project using the Angular 18 row, install matching packages in the
consumer directory and keep the resulting lockfile.

```sh
npm install --save-exact @angular/forms@18.2.14 @angular/common@18.2.14 @angular/platform-browser@18.2.14
```

For other rows use the exact version of `@angular/core` in the corresponding
manifest. The browser package satisfies a build peer dependency. Compile
the application with `--no-platform-browser` to reject runtime imports.

```ts
import { Component } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { NInput } from 'angular-nona-compat';
import { NInputValueAccessor } from 'angular-nona-compat/forms';

@Component({
  selector: 'name-editor',
  standalone: true,
  imports: [ReactiveFormsModule, NInput, NInputValueAccessor],
  template: `
    <n-input aria-label="Name" [formControl]="name" />
    @if (name.touched && name.invalid) { <p>Enter a name.</p> }
    <button type="button" (click)="name.reset()">Clear</button>
  `,
})
export class NameEditor {
  readonly name = new FormControl('', { validators: Validators.required, updateOn: 'blur' });
}
```

Import the directive alongside `NInput` in the standalone component.
It also matches `formControlName` and `ngModel` with their corresponding
Angular modules. Choose one value owner per field. For a forms binding
read the form control for its committed value or `displayValue()` on the
component for the text currently being edited. The original `value` model
belongs to the separate `[(value)]` API.

Null resets to an empty entry. Other values must be strings. Disable
a reactive field with its control. A user edit emits `valueChange` and
the accessor calls Angular's change callback. Angular decides when to
commit. Programmatic writes and reset emit no user edit. A real blur
marks the field touched. Removing or disabling a field does not guarantee
a blur event. The [example](https://github.com/nona-friends/angular-nona-compat/tree/v0.3.0/consumer/forms)
covers a group, a checkbox, a standalone model and a field updated on blur.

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
