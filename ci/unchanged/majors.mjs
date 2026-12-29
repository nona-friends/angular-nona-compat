import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, readFileSync, readdirSync, readlinkSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'

const [stage, major, folder] = process.argv.slice(2)
assert.match(major, /^(18|19|20|21|22)$/)
assert.ok(['prepare', 'compile'].includes(stage))
const elf = folder === '--elf'
const tools = resolve(folder && !elf ? folder : 'out/major-' + major)
const client = tools + '-client'
const build = join(tools, 'build')
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const save = (path, data) => writeFileSync(path, typeof data === 'string' ? data :
  JSON.stringify(data, null, 2) + '\n', {flag:'wx'})
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex')

// Construct an ordinary Angular input before adding any external tools.
// Keep compiler dependencies and npm integrity hashes from the same matrix row.
const manifest = json('matrix/' + major + '/package.json')
const lock = json('matrix/' + major + '/package-lock.json')
assert.equal(process.versions.node, manifest.engines.node)
manifest.name = lock.name = lock.packages[''].name = 'sample'
const core = manifest.dependencies['@angular/core']
// Keep Zone installed even for the zoneless control. Only the application's
// imports and polyfills should determine whether the runtime is bundled.
const zoneKey = 'node_modules/zone.js'
const zone = lock.packages[zoneKey] ?? json('matrix/19/package-lock.json').packages[zoneKey]
assert.equal(zone.version, major === '18' ? '0.14.10' : '0.15.1')
assert.match(zone.integrity, /^sha512-/)
lock.packages[zoneKey] = {...zone}
delete lock.packages[zoneKey].peer
manifest.dependencies['zone.js'] = zone.version
const supplemental = json('ci/unchanged/workspace-peers.json')[major]
for (const name of ['@angular/common', '@angular/platform-browser']) {
  const key = 'node_modules/' + name
  assert.equal(supplemental[key].version, core)
  assert.match(supplemental[key].integrity, /^sha512-/)
  manifest.dependencies[name] = core
  lock.packages[key] = supplemental[key]
}
lock.packages[''].dependencies = manifest.dependencies
manifest.scripts = {build: 'ngc -p tsconfig.json && node build.mjs'}
manifest.devDependencies['@babel/core'] = lock.packages['node_modules/@babel/core'].version
lock.packages[''].devDependencies = manifest.devDependencies
const scheduler = Number(major) < 20 ? 'provideExperimentalZonelessChangeDetection' :
  major === '20' ? 'provideZonelessChangeDetection' : ''
const files = {
  'package.json': structuredClone(manifest),
  'package-lock.json': structuredClone(lock),
  'index.html': '<!doctype html><app-root></app-root><script type="module" src="./dist/browser.js"></script>',
  'build.mjs': readFileSync('ci/unchanged/browser.mjs', 'utf8'),
  'tsconfig.json': {compilerOptions: {module: 'ESNext', target: 'ES2022', strict: true, types: [],
    rootDir: '.', outDir: 'dist',
    moduleResolution: 'bundler', experimentalDecorators: true, skipLibCheck: true},
    files: ['src/main.ts'], angularCompilerOptions: {strictTemplates: true}},
  'src/main.ts': [
    'import {Component, computed, signal} from "@angular/core";',
    ...(scheduler ? ['import {' + scheduler + '} from "@angular/core";'] : []),
    'import {bootstrapApplication} from "@angular/platform-browser";',
    '@Component({standalone:true, selector:"app-root", templateUrl:"./page.html", styleUrl:"./page.css"})',
    'class Page {',
    '  count = signal(0);',
    '  doubled = computed(() => 2 * this.count());',
    '  increment() { this.count.update(n => n + 1); }',
    '  ngOnDestroy() { console.log("PASS workspace destroy " + this.count() + " " + this.doubled()); }',
    '}',
    scheduler ? 'void bootstrapApplication(Page, {providers: [' + scheduler + '()]});' : 'void bootstrapApplication(Page);',
  ].join('\n'),
  'src/page.html': '<button (click)="increment()">Count {{ count() }}</button><p>Double {{ doubled() }}</p>',
  'src/page.css': 'p { color: #2468ab; }',
}
assert.doesNotMatch(JSON.stringify(files), /angular-nona-compat|nona:|native-platform:|<n-/)

const compat = json('package.json')
const archive = compat.name + '-' + compat.version + '.tgz'
if (stage === 'prepare') {
  mkdirSync(tools, {recursive:true})
  assert.deepEqual(readdirSync(tools), [])
  mkdirSync(client)
  mkdirSync(join(client, 'src'))
  for (const [name, contents] of Object.entries(files)) save(join(client, name), contents)
  const args = ['pack', '--silent', '--offline', '--ignore-scripts', '--pack-destination', tools]
  if (process.env.npm_execpath) execFileSync(process.execPath, [process.env.npm_execpath, ...args])
  else execFileSync('npm', args)
}
const integrity = 'sha512-' + createHash('sha512').update(readFileSync(join(tools, archive))).digest('base64')
const spec = 'file:' + archive
manifest.dependencies[compat.name] = spec
lock.packages['node_modules/' + compat.name] = {version: compat.version, resolved: spec, bin: compat.bin, integrity}

function snapshot() {
  return readdirSync(client, {recursive:true, withFileTypes:true}).map(item => {
    const file = join(item.parentPath, item.name)
    if (item.isSymbolicLink()) return [file.slice(client.length + 1), 'link:' + readlinkSync(file)]
    assert.ok(item.isDirectory() || item.isFile())
    return [file.slice(client.length + 1), item.isFile() ? hash(file) : null]
  }).sort()
}

if (stage === 'prepare') {
  save(join(tools, 'package.json'), manifest)
  save(join(tools, 'package-lock.json'), lock)
} else {
  assert.deepEqual(json(join(tools, 'package.json')), manifest)
  assert.deepEqual(json(join(tools, 'package-lock.json')), lock)
  for (const [name, version] of Object.entries({...manifest.dependencies, ...manifest.devDependencies})) {
    assert.equal(json(join(tools, 'node_modules', name, 'package.json')).version,
      name === compat.name ? compat.version : version, name)
  }
  const bin = join(tools, 'node_modules', compat.name, compat.bin['angular-nona'])
  for (const [name, contents] of Object.entries(files)) {
    const path = join(client, name)
    if (typeof contents === 'string') assert.equal(readFileSync(path, 'utf8'), contents)
    else assert.deepEqual(json(path), contents)
  }
  const inputs = json(join(client, 'dist/inputs.json'))
  assert.ok(inputs.some(p => p.includes('@angular/platform-browser/')))
  assert.ok(!inputs.some(p => p.includes('angular-nona-compat')))
  const browserSha256 = hash(join(client,'dist/browser.js'))
  const originalAot = hash(join(client,'dist/src/main.js'))
  const before = snapshot()
  const args = [client, 'build', '--entry', 'src/main.ts', ...(elf ? ['--elf'] : [])]
  const run = process.platform === 'win32' ? spawnSync(process.execPath, [bin, ...args], {cwd:tools, stdio:'inherit'}) :
    spawnSync(join(tools, 'node_modules/.bin/angular-nona'), args, {cwd:tools, stdio:'inherit'})
  assert.deepEqual(snapshot(), before)
  if (run.error) throw run.error
  assert.equal(run.status, 0, 'Build exit ' + (run.signal ?? run.status))
  const inspection = json(join(build, 'inspection.json'))
  const native = json(join(build, 'native.json'))
  assert.equal(inspection.ngcExit, 0)
  assert.deepEqual(inspection.globals, [])
  assert.deepEqual(inspection.input, native.input)
  assert.equal(native.input.count, Object.keys(files).length)
  assert.equal(native.entry, 'src/main.ts')
  assert.equal(native.versions['@angular/core'], core)
  assert.equal(native.versions['@angular/compiler-cli'], core)
  assert.equal(native.versions['@angular/common'], core)
  assert.equal(native.versions['@angular/platform-browser'], core)
  assert.deepEqual([...native.skippedScripts, ...native.skippedPolyfills, ...native.polyfills], [])
  assert.ok(native.dependencies.some(p => p.startsWith('node_modules/@angular/core/')))
  assert.ok(!native.dependencies.some(p => /@angular\/platform-browser|zone\.js/.test(p)))
  assert.equal(native.jsSha256, hash(join(build, 'application.js')))
  if (elf) assert.equal(native.elf.sha256, hash(join(build, 'application')))
  assert.equal(hash(join(build, 'aot/src/main.js')), originalAot, 'Changed AOT entry')
  const aot = readFileSync(join(build, 'aot/src/main.js'), 'utf8')
  assert.match(aot, /ɵɵdefineComponent/)
  const listener = aot.match(/ɵɵ(?:listener|domListener)\(/)?.[0]
  assert.ok(listener, 'Expected compiled click listener')
  const memory = spawnSync(process.execPath, [resolve('ci/unchanged/memory.mjs'), 'major'],
    {cwd:build, encoding:'utf8', timeout:15000})
  assert.equal(memory.status, 0, memory.stderr.slice(-1800))
  const destroy = memory.stdout.split(/\r?\n/).filter(line => line.startsWith('PASS workspace destroy'))
  assert.deepEqual(destroy, ['PASS workspace destroy 2 4'])
  console.log(memory.stdout)
  execFileSync(process.execPath, ['ci/unchanged/module.test.mjs', tools], {stdio:'inherit'})
  assert.deepEqual(snapshot(), before)
  save(join(tools, 'receipt.json'), {major, node:process.versions.node, versions:native.versions, integrity,
    input:native.input, inputLock:hash(join(client,'package-lock.json')), toolsLock:hash(join(tools,'package-lock.json')),
    listener:listener.slice(0,-1), buildExit:run.status, memoryExit:memory.status, destroy,
    browserSha256, originalAot, moduleExit:0, jsSha256:native.jsSha256, elf:native.elf})
  console.log('PASS installed workspace', core, listener, native.input.sha256, native.jsSha256)
}
