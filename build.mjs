import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const major = process.argv[2];
const target = process.argv[3] ?? 'probe';
if (!['probe', 'desk', 'native', 'native-gui', 'desk-gui', 'css-probe'].includes(target)) throw Error('Unknown build target ' + target);
if (!['18', '19', '20', '21', '22'].includes(major)) throw new Error('Supply an Angular major from 18 to 22');
const root = new URL('./', import.meta.url);
const row = new URL('matrix/' + major + '/', root);
const require = createRequire(new URL('package.json', row));
const { build } = require('esbuild');

await rm(new URL('src/', row), { recursive: true, force: true });
await cp(new URL('src/', root), new URL('src/', row), { recursive: true });
await cp(new URL('scheduling.ts', row), new URL('src/scheduling.ts', row));
await cp(new URL('tsconfig.base.json', root), new URL('tsconfig.json', row));
const manifest = require('@angular/compiler-cli/package.json');
const ngc = new URL('node_modules/@angular/compiler-cli/' + manifest.bin.ngc, row);
const compile = spawnSync(process.execPath, [fileURLToPath(ngc), '-p', 'tsconfig.json'], {
  cwd: fileURLToPath(row), stdio: 'inherit',
});
if (compile.error) throw compile.error;
if (compile.status !== 0) process.exit(compile.status ?? 1);
const entry = new URL('aot/' + target + '.js', row);
const componentTarget = target.startsWith('desk') ? 'desk-components' : target.replace(/-gui$/, '');
const aot = await readFile(new URL('aot/' + componentTarget + '.js', row), 'utf8');
if (!aot.includes('ɵɵdefineComponent') || !aot.includes('ɵɵlistener')) {
  throw new Error('Expected AOT component and custom-renderer listener instructions');
}
const output = new URL('out/' + major + '/', root);
await mkdir(output, { recursive: true });
const bundle = await build({
  entryPoints: [fileURLToPath(entry)],
  outfile: fileURLToPath(new URL(['desk', 'native', 'css-probe'].includes(target) ? target + '.mjs' : target + '.js', output)),
  bundle: true,
  platform: 'neutral',
  target: 'es2020',
  format: ['desk', 'native', 'css-probe'].includes(target) ? 'esm' : 'iife',
  define: { ngJitMode: 'false', ngDevMode: 'false', ngServerMode: 'false' },
  metafile: true,
});
const inputs = Object.keys(bundle.metafile.inputs);
if (inputs.some(path => /@angular\/(platform-|common\/|compiler\/)|zone\.js/.test(path))) {
  throw new Error('Unexpected browser, JIT, or Zone.js dependency');
}
await writeFile(new URL(target === 'desk' ? 'desk-inputs.json' : 'bundle-inputs.json', output), JSON.stringify(inputs, null, 2) + '\n');
console.log('AOT Angular ' + manifest.version + ' / Node ' + process.version);
