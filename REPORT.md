# Verification

## Build and Node witness

Observed on Windows with Node 22.22.3, using the local two-CPU BelowNormal
wrapper. Each row ran Angular full AOT, esbuild, then the bundled fixture via
Node. The results cover only the logical renderer path.

| Angular core / compiler / compiler-cli | TypeScript | Scheduling | AOT and Node witness | Nona ELF | GTK |
| --- | --- | --- | --- | --- | --- |
| 18.2.14 | 5.5.4 | Experimental zoneless provider | PASS | Pending CI | Pending |
| 19.2.25 | 5.8.3 | Experimental zoneless provider | PASS | Pending CI | Pending |
| 20.3.36 | 5.9.3 | Stable zoneless provider | PASS | Pending CI | Pending |
| 21.2.27 | 5.9.3 | Default zoneless | PASS | Pending CI | Pending |
| 22.3.3 | 6.0.3 | Default zoneless | PASS | Pending CI | Pending |

The npm registry returned `latest=22.3.3` and HTTP 404 for both core and
compiler-cli at 22.3.4, while the official GitHub latest-release page showed
22.3.4. The table pins the highest installable stable release observed.
[Angular release](https://github.com/angular/angular/releases/tag/v22.3.4).
[Angular compatibility table](https://angular.dev/reference/versions).
[npm versions](https://www.npmjs.com/package/@angular/core?activeTab=versions).

Every successful row printed its Angular version, `rendered 0, 2, 4` and
`PASS 2/4 destroyed=1 listeners=0`. The fixture uses Angular's scheduled
change detection and `ApplicationRef.whenStable()` after each event.
The bundle input audit disallows platform-browser, Angular Common, Angular
Compiler (JIT) and Zone.js. The probe checks that window and document globals
are absent. Bootstrap uses Angular's private core entry point and root injector
scope, with an ErrorHandler and the native renderer factory.

## Angular 22 bootstrap and AOT boundaries

With a directive-free standalone template, 22.3.3 generated `ɵɵdomElementStart`
and `ɵɵdomListener`. Importing a standalone marker directive gives ngc the
full renderer compilation mode. The build asserts the renderer listener
instruction is emitted. Passing a root object directly triggered a reference
to the browser's `Element` global from Angular 22 argument normalization.
Passing the named renderer host selects Angular's string overload and the
renderer resolves the name to its owned root.

Angular core 22 reads a style head even without an installed shared styles
service. The adapter sets Angular core's internal document reference to a
frozen object with only `head: null`. The fixture has no document global,
document injection provider, style host provider or document methods. The
adapter is specific to this style-free path.

Linux and GTK evidence will be recorded when the corresponding processes run.

Verified with `validate.ps1 <major>` under the workspace CPU wrapper.
Each final invocation returned 0. These SHA-256 values identify the local
JavaScript witnesses produced on Windows.

```text
18  0ca3b71afe3dd08237c4ef71b12f949cd5f6dfd654ecd7d9547237030bff12f6
19  998013bd9036e6e4d6a2c3580570aced5821fef883c057c590800543b6f03c38
20  41078f6126b92af985fbb9b087fe57931e4abd257693a6d774413928d1220e81
21  57b41252b7593e8804697f82539e12f2e397e530a6c48fdf72ecd4a1659230d8
22  8273b8e8fdd27ea946c77909b2f8ed91c87d7bcd9a5382604a4e0679cf1455fe
```
