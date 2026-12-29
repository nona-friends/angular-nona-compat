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
node ci/unchanged/desktop.mjs compile
```

The dependency list selects build inputs from the pinned upstream npm lock.
The generated manifest, lock, node_modules, compiler configuration, output and
receipt are siblings of the client checkout. Electron supplies types only.
The original desktop-napi declaration is copied into the external tools.
No client postinstall, webpack config, app code, native addon or service runs.
The source fingerprint includes the checkout's files and directories except
Git metadata. The job also checks for tracked, untracked and ignored changes.

The driver invokes the following command from out/desktop-tools after
installing the original type declaration. It checks the checkout fingerprint
again after the command and verifies the emitted Angular definitions.

```sh
./node_modules/.bin/angular-nona-inspect client build --project desktop --tsconfig apps/desktop/tsconfig.renderer.json
```

Only two JSON files are uploaded. receipt.json records input and output
fingerprints, package integrity, compiler versions and exit status.
build/inspection.json lists partial libraries, external imports and free
host references in application JS. Angular Linker transforms partial libraries
in memory. The analysis keeps platform, binary and stylesheet imports external.
It does not test CSS processing, native linking, application launch or routes.
