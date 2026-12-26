# Reproducing the standalone SDK compilation timeout

The [Linux SDK job](https://github.com/nona-friends/angular-nona-compat/actions/runs/51942489657/job/160595976269)
ran on Ubuntu 24.04 x86-64 with PR head
`58441838e09ad200f47592952d09334507f9f53b`. The harness uses the official
SDK JavaScript fallback without Angular, GTK, WebAssembly, an account,
network calls from the SDK or a browser environment.

## Original reproduction

In a fresh checkout of that commit use Node 22.22.3, npm, curl, tar and file.

```sh
npm ci --prefix matrix/21 --ignore-scripts --no-audit --no-fund
mkdir -p out
curl -fsSL -o out/sdk.tgz https://registry.npmjs.org/@bitwarden/sdk-internal/-/sdk-internal-0.2.0-main.1389.tgz
node consumer/bitwarden/sdk/build.mjs
bash ci/build-elf.sh sdk-probe
```

The first script verifies the SDK tarball against the pinned integrity
digest and runs the bundled probe in a Node VM. The four final messages were

```text
SDK initialized
SDK client constructed
SDK generator returned a valid length
SDK closed
```

The build script checked the release archive SHA-256
`809bdfa515a4336709f30374910bfe43659636896a3dbec13ae4551160c70da5`.
The self-hosted CLI printed `0.38.0`. At 14:37:22 UTC on 2026-12-26
it entered the timed command below. The runner reported exit 124 at
14:52:22 UTC. No other compiler output or SDK ELF run was recorded.

```sh
timeout 900 out/sdk-probe/sdk/nona-0.38.0-linux-x64/nona build out/sdk-probe/probe.js -o out/sdk-probe/probe --target linux-x64
```

The evidence places this failure in the compile command. It cannot
distinguish slow progress, a stalled compiler or a particular phase.
The original job did not record a hash of the input bundle. Later probes
also refresh generated views on memory growth and check that behavior.

## Reproduction with the Desktop SDK

The Linux run for
[`ac712d4f5c54c3c2b97d52c6204211b45bdd0293`](https://github.com/nona-friends/angular-nona-compat/actions/runs/51944948335)
compiled both inputs with the same published CLI. On 2026-12-26 the
[SDK-only job](https://github.com/nona-friends/angular-nona-compat/actions/runs/51944948335/job/160603690269)
ran from 16:08:49 to 16:23:49 UTC inside `timeout 900`. The
[Desktop compile command](https://github.com/nona-friends/angular-nona-compat/actions/runs/51944948335/job/160603689970)
ran from 16:09:15 to 16:24:15 UTC. Both returned 124 before an ELF
could be verified. The SDK control completed through `SDK closed`.
The Desktop Node checks also passed, including the private file test.
Neither failure identifies the slow compiler phase.

To reproduce the Desktop case at that revision, use the Linux prerequisites
above and a fresh checkout of the compatibility repository.

```sh
mkdir -p out/bitwarden/receipts out/21
git init out/upstream
git -C out/upstream fetch --depth=1 https://github.com/bitwarden/clients.git 6fdd01bf2bdcee11012e77942ebdff66062b3296
git -C out/upstream checkout --detach FETCH_HEAD
npm ci --prefix matrix/21 --ignore-scripts --no-audit --no-fund
npm run build:bitwarden -- out/upstream
npm run test:bitwarden
npm run test:profiles
cp out/bitwarden/desktop.js out/21/probe.js
bash ci/build-elf.sh 21
```

Acceptance requires the SDK control and ELF to emit the same markers,
followed by the full Desktop scenario in clean Ubuntu. Increasing a
timeout or obtaining a successful compiler exit alone cannot establish this.

## Timed inputs from the published compiler

The [next Ubuntu run](https://github.com/nona-friends/angular-nona-compat/actions/runs/51947511492)
recorded checkout `a7739572d9c3fa07d7dd51872069174a91c965e3`.
Both controls passed before the self-hosted 0.38.0 compiler started.
The outer time measurement covers the build script, including the download.
Each compile command hit its own 900-second deadline and returned 124.

| Job | Input bytes | Input SHA-256 | Wall time (s) | Peak RSS (KiB) |
| --- | ---: | --- | ---: | ---: |
| [SDK](https://github.com/nona-friends/angular-nona-compat/actions/runs/51947511492/job/160611695677) | 31827436 | `f9fa873c6d78bc473b7f8bbf9553a0495c790f9198f78495a6db4dad552af8cd` | 900.94 | 565476 |
| [Desktop](https://github.com/nona-friends/angular-nona-compat/actions/runs/51947511492/job/160611695978) | 32753464 | `aa58d068f9f974c0ad1ff4bc08487fad1fdadd2b9ed303b23069712313d27fdd` | 901.11 | 604296 |

The cutoff was at 18:03:33 UTC and 18:08:46 UTC on 2026-12-26 respectively.
Neither job recorded the active compiler phase or a verified ELF. These
figures describe only the historical inputs in the table.

## First successful Linux SDK probe

On 2026-12-26 the [five-marker SDK job](https://github.com/nona-friends/angular-nona-compat/actions/runs/51967205942/job/160673613852)
passed at PR head `ddf911c1197097ec9d4ad9c11b9f35694cede45f`, checkout
`db81fa314feee332edd255c95459ff92717bdfb4`. Its 31827436-byte input
matched the previous timeout input byte for byte by SHA-256. This run used
the Nona 0.38.0 source compiler and phase instrumentation described below.
The compile step exited 0 in 870.38 seconds with peak RSS 10414788 KiB.
The ELF ran under `timeout 60` in Ubuntu 24.04 with `--network none`
after checking that both Node and npm were absent. All five expected status
lines appeared on the control and the ELF paths.

| File | SHA-256 |
| --- | --- |
| SDK input | `f9fa873c6d78bc473b7f8bbf9553a0495c790f9198f78495a6db4dad552af8cd` |
| Static x86-64 ELF | `f70c8d6949a9d8ce41c7886cfd070feeac48b045a0daed6e619bf9068788de5f` |
| [Receipts ZIP](https://github.com/nona-friends/angular-nona-compat/actions/runs/51967205942/artifacts/17929970234) | `628e3543c834841e12dbcb8407aa6faf9e1f94c21d69e0a878a09c635d4c89f3` |

The downloaded archive matched the ZIP hash. All 255 recorded phase IDs
had a matching end event. Inclusive durations for the compiler on Node
26.9.0 are shown below. Lowering is part of the front end.

| Phase | Trace ID | Seconds |
| --- | ---: | ---: |
| Front end | 3 | 509.524 |
| Lexing the probe | 8 | 5.467 |
| Parsing the probe | 9 | 4.289 |
| Lowering the probe | 243 | 452.588 |
| Code generation | 245 | 345.528 |
| Linking | 255 | 13.785 |

The upload contains receipts only. This result establishes initialization,
settings, client construction, view refresh after memory growth, generation
and cleanup for this specific probe. It does not measure the self-hosted
compiler's bottleneck or establish that the Desktop window runs.

## Current experiment

Use the [build instructions](../README.md#build) and the
[standalone probe](../README.md#coverage) on the current checkout.
The build host for Nona uses Node 26.9.0 and source revision
`3a785121c27273241c9b92d2efe42c8dbde96958`. Both jobs use a fresh archive,
the release lockfile, their own compiler cache and a 2400 second deadline.
The SDK job runs Nona's `bench/compiler/instrument.mjs` against the temporary
compiler output. The Desktop job uses the uninstrumented compiler.

Read `out/sdk-probe/receipts` or `out/bitwarden/receipts` for the revision,
input and compiler hashes, build stage, elapsed time, maximum RSS and exit
code. The SDK job also stores hashes of the instrumentation and a trace.
Each begin event in `phases.jsonl` has an ID. Match end events by ID.
An open phase at exit shows where to investigate. A passing SDK run also
requires all eight markers in the same order in an isolated Ubuntu container
and a zero process exit. Compare `control.log` with `sdk.log`. The first
marker precedes execution of the bundled imports. Further markers distinguish
fallback loading, initialization, settings construction, client creation,
memory growth, generation and cleanup. The separate GTK job must
pass native input and teardown for acceptance. The CI build artifact
includes matching sources and notices so that separate jobs can test
the same executable. Its presence alone makes no runtime claim.

The [first Desktop launch with the SDK](../../../REPORT.md#first-sdk-backed-desktop-elf)
used the uninstrumented compiler at this pin. Compilation completed in
974.30 seconds. The GTK driver stopped at the settings search field.

## Cross-compilation control

On Windows x86-64, Node 26.9.0 built that archived Nona release using
`npm ci --offline --ignore-scripts` and `npm run build`. The application
input was `bundle.js` from `npm run test:consumer -- 21` on Node 22.22.3.
The small input was `console.log('Source compiler check');` followed by CRLF.
Both runs used the same input path within an otherwise fresh directory.
For each input, run the following commands in the temporary compiler directory
with the input saved as `probe.js`.

```sh
export NONA_CACHE_DIR="$PWD/cache"
node dist/cli.js build probe.js -o a --target linux-x64
node bench/compiler/instrument.mjs .
NONA_PROFILE="$PWD/phases.jsonl" node dist/cli.js build probe.js -o b --target linux-x64
sha256sum probe.js a b
cmp a b
```

| Control | Input SHA-256 | Common ELF SHA-256 |
| --- | --- | --- |
| Small script | `be5962079dfffad3752fb00d81d19de247a932ec11e8478407521139cf123e7a` | `00967bbd86c4bb21097d08f3a92766f3aad8f16f853a848748aa23245845cce7` |
| Angular 21.2.27 at af1128f, 769898 bytes | `c30161f552593abca1235982b247b836761172cbe34d22375c98511eb225d87d` | `f19cd3ba8a5a68ef4f3be21a97bf7cbb9d46bf52a11b35acd22120cce1fdecf5` |
| Angular 21.2.27 with scrolling at 1a8d57d, 774923 bytes | `76f6e40634a96b953d3f9aa598a9954be8ddf1e3bc01acf2dc6fef0723af688e` | `dc301309971e5abad807a12893b7b1dfc8ec2e9643ada982bfd39fc48b165d48` |

Each Angular run wrote two distinct cache entries and reached linking.
The two ELF files each measured 34045952 bytes after the remount fixes
and 34119680 bytes with the scrollable form.
No Linux execution is inferred from the cross-compiled files.
