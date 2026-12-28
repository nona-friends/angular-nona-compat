# v0.3.0 — Angular Forms and nested workspace builds

- Use `NInputValueAccessor` from `angular-nona-compat/forms` with `FormControl`, `formControlName` or `ngModel`. Angular handles validation, reset, disabled state and deferred updates on blur. Existing `[(value)]` applications can keep their core-only dependencies.
- Build nested TypeScript entry points and use inherited path mappings in a dedicated source tree. The builder checks source boundaries before compiling.
- Submit a form by pressing Enter in an external native input or `n-input`. The renderer respects explicit form ownership, disabled submitters and duplicate IDs.
- The release checks install the package in independent projects on Angular 18–22. The Angular 18 forms example also runs as a GTK 4 ELF in Ubuntu 24.04 on X11 under Xvfb. See `test-report.json` and the forms receipts in `native-evidence.tar.gz` for the exact coverage.

The target remains Nona 0.38.0 on Linux x86-64. The browser package can be installed as a peer of Angular Forms during the build. The new forms example requires its runtime import check to pass with `--no-platform-browser`.

# v0.2.0 — Standalone controls and Angular workspace builds

- Import `NColumn`, `NRow`, `NText`, `NButton` and `NInput` in standalone components. Bind a string signal with `[(value)]` and request focus when a control appears.
- Compile workspace aliases and partially compiled Angular libraries. Use `--compact` to reduce bundle whitespace and `--no-platform-browser` to reject runtime imports of the browser platform.
- Use native password fields, multiline editors, single selects, accessible labels, keyboard events, window shortcuts and explicit clipboard writes. Forms support disabled fieldsets and submit buttons outside the form.
- Keep controls intact across same-frame moves. Opt into a scrolling viewport for forms larger than the window.
- Install the package archive from GitHub Releases. The release includes the two ticket workspaces, native test evidence, checksums and dependency notices. See SYSTEM-REQUIREMENTS.md for platform and build requirements.

This preview targets Nona 0.38.0 on Ubuntu 24.04 x86-64 with GTK 4.14+. Native checks use X11 under Xvfb. The Taiga integration uses selected components and a separate platform adapter. General browser and CSS compatibility remain outside this preview.

# v0.1.0 — Native ticket workspace preview

- Angular AOT, signals, standalone components, inputs and outputs, dependency injection and retained Renderer2/native scene.
- Fictional ticket workspace with search, pagination, sort, status filters, editor, validation, create, cancel and undo.
- Local package archive and external consumer build workflow, with pinned framework and compiler tooling.
- Hosted Linux x86-64 native input and responsiveness scenarios at 250 and 1,000 records. The accompanying manifest and test report identify the exact release commit and native receipts.

This preview targets Ubuntu 24.04 with GTK 4.14+. See SYSTEM-REQUIREMENTS.md and the compatibility report for the supported boundary.
