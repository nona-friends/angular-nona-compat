# Native Angular compatibility

## Compatibility goal for existing applications

An application author should be able to point the external build tool at an
existing Angular workspace. Preserve the original entry point and bootstrap,
components, services, TypeScript, HTML, styles, imports, configuration,
manifests and locks. The normal Angular build must remain usable. Keep all
Nona dependencies, generated files and platform adapters outside the project.
Do not require new tags, directives, a second UI or an alternative main.ts.
Use the application's Angular compiler and preserve template diagnostics.

Run unchanged third-party projects, including the open-source Bitwarden
Desktop renderer, as compatibility tests. Check the source tree before and
after the build, including new files. Test through the installed package.
Report AOT compilation, native linking, launch and functional coverage
separately. Only scenarios exercised on the actual application count.
Document every platform substitution and report unsupported operations at
their source. Use synthetic data and isolated services for runtime tests.

This is the acceptance target. The original controls and consumer fixtures
below remain regression tests. Their success alone does not establish
compatibility with an unchanged Angular application.

## Runtime contract

Build ordinary Angular standalone TypeScript components and external templates
using the matching Angular AOT compiler. Angular owns component state,
scheduling, rendering instructions and lifecycle. RendererFactory2 and Renderer2
route updates through a logical tree into `nona:gui` and GTK 4. The runtime
target is a Nona v0.38.0 Linux x86-64 ELF on Ubuntu 24.04, GTK 4.14 or later.
Node, TypeScript and npm are build tools. The binary must launch on a graphical
system without installed Node, Electron, Chromium, a WebView or a browser DOM.

## First checkpoint

Render an external template through real Angular and an in-memory Renderer2.
Use `signal(0)` and a computed value. Dispatch two click events through the
renderer and wait on Angular's own stability signal. Require rendered values
0, 2 and 4, one `ngOnDestroy` call and no remaining click subscription.
Run this AOT fixture as a Nona ELF and record versions, commands, commit,
exit status, output, binary SHA-256, libraries and CI job for each major.
Keep private Angular APIs in the platform adapter. Document and test the
boundary of any infrastructure shim.

## Native renderer

Support creation, insertion, movement and deletion of elements, text and
comments, sibling and parent traversal, properties, attributes, subscriptions,
unsubscription and destruction. Batch native changes. Comment and other
structural anchors take no GTK layout space. Keyed reorder preserves widget
identity. Independent updates preserve window identity, focus, selection and
caret. Report unsupported HTML, CSS and DOM operations explicitly. Test Angular
stability and native frame application independently using observable
completion. Native close destroys the Angular application and exits the process.

Implement standalone NColumn/NRow with gap and padding, NText, NButton with
disabled and click, and NInput with value, valueChange, two-way binding and
placeholder. Demonstrate interpolation, property/event binding, conditional
blocks, tracked loops, projection, child inputs and outputs, signals, computed
values and component lifecycle. Ten native counter clicks must display 10.
Use only synthetic service entries «Сервер» and «Генератор» in the searchable
demonstration, with a standalone service-row component.

Automate «ген», an empty result, clearing, toggling, keyed reorder, Cyrillic
input, focus/selection/caret across an adjacent update, 100 mount/unmount cycles
with stable subscription counts, programmatic value without input echo, and
clean window shutdown. Label Xvfb results X11. Report actual GTK checks by
major and record whether each scenario ran.

## Version coverage

Include every stable major from 18 through the highest stable version
available in npm. A row pins the same released core, compiler and compiler-cli
version, a supported TypeScript version, and its build Node version. When
adding a major, verify upstream release and registry availability, install a
new independent lock file, review bootstrap and the AOT renderer instructions,
and run the same ELF acceptance before advertising support. Do not duplicate
the tree or GUI code per row.

Arbitrary HTML/CSS, SSR/hydration, browser libraries, Router, animations, HMR
and registry publication are outside the initial release. The optional Angular Forms entry point must support standalone
NInput and preserve ordinary two-way value binding in projects without Forms.

## Installed forms and workspace acceptance

Run the packed CLI on every pinned major. Check a nested entry point,
inherited aliases, external templates and the emitted JavaScript used by
the linker. Reject sources and inherited configurations outside the
dedicated source tree. Keep the package and its subpaths reserved.

For the optional value accessor, test user edits, programmatic writes,
validators, reset, disabling, template-driven and reactive controls,
deferred updates on blur, Enter, explicit submit and teardown. Check
Angular stability and the applied native scene separately. Reject browser
platform imports in this consumer. The GTK check uses real X11 input on
the Angular 18 build. A disabled control cannot accept edits. Removing
a widget does not promise a final blur event.
