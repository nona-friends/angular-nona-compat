# System requirements for angular-nona-compat v0.3.0

## Run a native application

Use Ubuntu 24.04 LTS on x86-64, GTK 4.14 or later and a graphical
session. Install GTK and a font with Cyrillic coverage.

```sh
sudo apt-get update
sudo apt-get install libgtk-4-1 fonts-dejavu-core
```

The executable loads GTK and its system libraries. It does not require
an installed Nona SDK, Node.js, npm, TypeScript, a browser, Electron or a
WebView. A headless shell alone cannot display a GTK application. The
automated graphical scenarios target X11 under Xvfb. Wayland, Windows,
macOS and platform-specific input methods have no equivalent coverage.

### Ticket desk

Put the downloaded ELF, `THIRD-PARTY-NOTICES.tar.gz` and the matching
`SHA256SUMS` in one directory. Keep the accompanying notices with the ELF.
Check the entry for the file you downloaded before launching it.

```sh
grep '  THIRD-PARTY-NOTICES\.tar\.gz$' SHA256SUMS | sha256sum -c - &&
tar -xzf THIRD-PARTY-NOTICES.tar.gz &&
grep '  angular-ticket-desk-linux-x64$' SHA256SUMS | sha256sum -c - &&
chmod +x angular-ticket-desk-linux-x64 &&
./angular-ticket-desk-linux-x64
```

The default session contains 250 synthetic tickets. Changes last only
until the application exits. To load 1,000 tickets, set the environment
variable when starting the program.

```sh
NONA_DESK_RECORDS=1000 ./angular-ticket-desk-linux-x64
```

If you use `angular-ticket-desk-linux-x64-1000-verified`, substitute
its full filename in the checksum, permission and launch commands.
The dataset size is selected by the environment variable.

Compare `build-manifest.json` with the desired source commit and
`test-report.json` with the target scenario. A successful JavaScript
build or a headless ELF probe alone gives no evidence of GTK input,
focus, rendering or shutdown. Historical results for one application or
framework version do not establish coverage for another.

## Build tools

Use Node.js **22.22.3** with npm. Use one complete row from the
`matrix/` directory. The CLI checks exact package versions. The three
Angular packages `@angular/core`, `@angular/compiler` and
`@angular/compiler-cli` must share the version in the second column.

| Major | Angular | TypeScript | Angular scheduling |
| --- | --- | --- | --- |
| 18 | 18.2.14 | 5.5.4 | Experimental zoneless provider |
| 19 | 19.2.25 | 5.8.3 | Experimental zoneless provider |
| 20 | 20.3.36 | 5.9.3 | Zoneless provider |
| 21 | 21.2.27 | 5.9.3 | Zoneless by default |
| 22 | 22.3.4 | 6.0.3 | Zoneless by default |

These are development pins. The v0.3.0 archive keeps Angular 22.3.3.
For `angular-nona`, install matching @angular/common and
@angular/platform-browser for compilation in the external tools directory.
The native linker excludes the browser platform. The workspace matrix
uses separate installs for the browser build and the native compiler.

All five rows pin RxJS 7.8.2, tslib 2.8.1 and esbuild 0.25.10. Preserve
the consumer lockfile and the local package archive. The Taiga UI
settings example has separate dependencies pinned to Angular 18.2.14
and Taiga UI 4.76.0. Its library imports require a different dependency
policy from the core example. See the [build instructions](README.md).

For `--elf`, use a Linux x64 build host with Bash, GNU core utilities,
`find`, `grep`, `curl`, CA certificates, `tar`, `gzip` and `file`.
The build needs access to the npm dependencies and the
[Nona v0.38.0 Linux x64 SDK](https://github.com/nona-friends/nona/releases/tag/v0.38.0).
The build script verifies `nona-0.38.0-linux-x64.tar.gz` before extraction.
Its SHA-256 is
`809bdfa515a4336709f30374910bfe43659636896a3dbec13ae4551160c70da5`.

The clean Ubuntu probe requires `sudo`, `debootstrap` and support for
a network namespace and chroot. The graphical test drivers also use
Xvfb, X11 input tools, D-Bus, AT-SPI and a window manager. These are
test dependencies. Interactive use only requires the graphical runtime
described above.

## Distribution

When distributing an ELF, include Nona's
[LICENSE](https://github.com/nona-friends/nona/blob/3a785121c27273241c9b92d2efe42c8dbde96958/LICENSE)
and [THIRD_PARTY_NOTICES.md](https://github.com/nona-friends/nona/blob/3a785121c27273241c9b92d2efe42c8dbde96958/THIRD_PARTY_NOTICES.md)
alongside the executable. Include the notices and sources required by
the application and its dependencies.

## Optional Angular Forms

Install `@angular/forms`, `@angular/common` and the peer dependency
`@angular/platform-browser` with the exact same version as the chosen
`@angular/core` row. Keep the updated consumer lockfile. A core-only
project does not need these packages. The independent forms check rejects
browser platform code in its runtime bundle.
