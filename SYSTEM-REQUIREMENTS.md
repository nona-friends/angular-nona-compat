# System requirements

- Ubuntu 24.04 LTS x86-64 with a working graphical session, GTK 4.14 or later, and a font with Cyrillic support.
- Install runtime system dependencies with `sudo apt-get install libgtk-4-1 fonts-dejavu-core`.
- Extract or download the ELF, grant executable permission with `chmod +x angular-ticket-desk-linux-x64`, and run it.
- The default dataset contains 250 synthetic tickets. Set `NONA_DESK_RECORDS=1000` to exercise the larger dataset.
- Node 22.22.3, npm, and the pinned Nona SDK are build tools. The final program loads native GTK and its system libraries.
- The preview uses native X11/GTK. The acceptance report identifies Xvfb, actual tested framework versions, and performance observations.
- Windows and macOS native GUI, generic HTML/CSS, browser libraries, and platform-specific IME coverage remain outside the supported preview.
- Field placeholder strings supply accessible names. An internal empty-field placeholder and an atomic multi-element GTK transaction require platform support.
