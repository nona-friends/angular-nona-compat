# angular-nona-compat

An experimental Angular renderer for [Nona](https://github.com/40oleg/nona).
The target is Ubuntu 24.04 x86-64 with GTK 4.14 or later, using the published
[Nona v0.38.0 SDK](https://github.com/40oleg/nona/releases/tag/v0.38.0).

The first checkpoint builds a normal standalone Angular component with an
external template, and exercises it through a logical tree. See [SPEC.md](SPEC.md)
for the acceptance criteria and [REPORT.md](REPORT.md) for verified results.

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
