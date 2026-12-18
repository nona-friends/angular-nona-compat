#!/usr/bin/env node
import { cp, mkdir, mkdtemp, readFile, writeFile, rm, copyFile, chmod } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { resolve, basename, dirname } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const [major, sourceDirectory, entry, output, flag] = process.argv.slice(2)
if (!['18','19','20','21','22'].includes(major) || !sourceDirectory || !entry ||
    basename(entry) !== entry || !entry.endsWith('.ts') || !output || (flag && flag !== '--elf')) {
  throw Error('Usage: angular-nona-build <major> <source-dir> <entry.ts> <output> [--elf]')
}
if (flag && (process.platform !== 'linux' || process.arch !== 'x64')) throw Error('ELF build requires Linux x64')
const consumer = process.cwd()
const root = new URL('./', import.meta.url)
const require = createRequire(resolve(consumer, 'package.json'))
const matrix = new URL('matrix/' + major + '/', root)
const manifest = JSON.parse(await readFile(new URL('package.json', matrix), 'utf8'))
for (const [name, version] of Object.entries({...manifest.dependencies, ...manifest.devDependencies})) {
  const installed = require(name + '/package.json').version
  if (installed !== version) throw Error(name + ': expected ' + version + ', found ' + installed)
}
const staging = await mkdtemp(resolve(consumer, '.nona-build-'))
function run(command, args) {
  const result = spawnSync(command, args, {cwd:staging, stdio:'inherit'})
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(command + ' failed: ' + result.status)
}
try {
  const source = resolve(staging, 'src')
  await cp(resolve(consumer, sourceDirectory), source, {recursive:true})
  const compat = resolve(source, 'compat')
  await mkdir(compat)
  for (const name of ['tree.ts','runtime.ts','scene.ts','native.ts']) {
    await cp(new URL('src/' + name, root), resolve(compat, name))
  }
  await cp(new URL('scheduling.ts', matrix), resolve(compat, 'scheduling.ts'))
  const config = JSON.parse(await readFile(new URL('tsconfig.base.json', root), 'utf8'))
  config.compilerOptions.paths = {'angular-nona-compat': ['./src/compat/native.ts']}
  await writeFile(resolve(staging, 'tsconfig.json'), JSON.stringify(config))
  const compiler = require('@angular/compiler-cli/package.json')
  const ngc = resolve(dirname(require.resolve('@angular/compiler-cli/package.json')), compiler.bin.ngc)
  run(process.execPath, [ngc, '-p', 'tsconfig.json'])
  const {build} = require('esbuild')
  const destination = resolve(consumer, output)
  const js = flag ? resolve(staging, 'out', major, 'probe.js') : destination
  const result = await build({
    entryPoints: [resolve(staging, 'aot', entry.replace(/\.ts$/, '.js'))],
    outfile: js, bundle:true, platform:'neutral', target:'es2020', format:'iife',
    alias: {'angular-nona-compat': resolve(staging, 'aot/compat/native.js')},
    define: {ngJitMode:'false', ngDevMode:'false', ngServerMode:'false'}, metafile:true
  })
  const inputs = Object.keys(result.metafile.inputs)
  if (inputs.some(path => /@angular\/(platform-|common\/|compiler\/)|zone\.js/.test(path))) {
    throw Error('Unexpected browser, compiler or Zone.js dependency')
  }
  if (flag) {
    run('bash', [fileURLToPath(new URL('ci/build-elf.sh', root)), major])
    await mkdir(dirname(destination), {recursive:true})
    await copyFile(resolve(staging, 'out', major, 'probe'), destination)
    await chmod(destination, 0o755)
  }
  console.log('PASS consumer bundle, Angular', manifest.dependencies['@angular/core'])
} finally {
  await rm(staging, {recursive:true, force:true})
}
