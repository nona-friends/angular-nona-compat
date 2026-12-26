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
