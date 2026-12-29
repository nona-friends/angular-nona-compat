import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {buildProfile} from './lock.mjs'

const revision = 'ff43b02e59dfa604386bb382034b2cd07c2bcd8a'
const tools = resolve('out/workspace')
const checkout = join(tools, 'client')
const source = join(checkout, 'examples/angular')
const stage = process.argv[2]
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const save = (file, data) => writeFileSync(join(tools, file), JSON.stringify(data, null, 2) + '\n', {flag:'wx'})
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const lock = join(source, 'package-lock.json')
function verify() {
  const git = (...args) => execFileSync('git', args, {cwd: checkout, encoding:'utf8'}).trim()
  assert.equal(git('rev-parse', 'HEAD'), revision)
  assert.equal(git('status', '--porcelain', '--untracked-files=all', '--ignored'), '')
  assert.equal(hash(lock), '4048fb1e9b90c71328542775c3cfdac043a75fe45f3e82de8ece87819a4963e0')
}
verify()
const profile = buildProfile(json(lock), [
  '@angular/core', '@angular/compiler', '@angular/compiler-cli', '@angular/common', '@angular/forms',
  '@angular/platform-browser', '@angular/router', 'typescript', 'rxjs', 'tslib', 'esbuild', '@babel/core',
  'todomvc-app-css', 'todomvc-common', 'zone.js',
])
const compat = json('package.json')
const archive = compat.name + '-' + compat.version + '.tgz'
if (stage === 'prepare') {
  execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--pack-destination', tools], {stdio:'inherit'})
}
const integrity = 'sha512-' + createHash('sha512').update(readFileSync(join(tools, archive))).digest('base64')
const spec = 'file:' + archive
profile.manifest.dependencies[compat.name] = spec
profile.lock.packages['node_modules/' + compat.name] = {
  version: compat.version, resolved: spec, bin: compat.bin, integrity,
}
if (stage === 'prepare') {
  save('package.json', profile.manifest)
  save('package-lock.json', profile.lock)
} else if (stage === 'compile') {
  assert.deepEqual(json(join(tools, 'package-lock.json')), profile.lock)
  for (const [name, version] of Object.entries(profile.manifest.dependencies)) {
    assert.equal(json(join(tools, 'node_modules', name, 'package.json')).version,
      name === compat.name ? compat.version : version, name)
  }
  const script = 'node_modules/todomvc-common/base.js'
  const cli = join(tools, 'node_modules/.bin/angular-nona')
  const build = spawnSync(cli, [source, 'native', '--skip-script', script, '--elf'], {cwd: tools, stdio:'inherit'})
  verify()
  if (build.error) throw build.error
  assert.equal(build.status, 0, 'Build exit ' + (build.signal ?? build.status))
  const result = json(join(tools, 'native/native.json'))
  assert.equal(result.entry, 'src/main.ts')
  assert.equal(result.versions['@angular/core'], '21.2.11')
  assert.deepEqual(result.input, {count:27, sha256:'064abc1f282d3dcc8792b58a38439e79df08e6dcaaf9e6924cd0e15f5d9b7295'})
  assert.deepEqual(result.skippedScripts, [script])
  assert.deepEqual(result.skippedPolyfills, [])
  assert.deepEqual(result.polyfills, ['zone.js'])
  assert.equal(result.versions['zone.js'], '0.16.1')
  assert.ok(result.dependencies.includes('node_modules/zone.js/fesm2015/zone.js'))
  assert.equal(result.application.length, 9)
  assert.equal(result.styles.length, 3)
  assert.equal(result.jsSha256, hash(join(tools, 'native/application.js')))
  assert.equal(result.elf.sha256, hash(join(tools, 'native/application')))
  for (const dep of ['core', 'forms', 'router']) {
    assert.ok(result.dependencies.some(path => path.startsWith('node_modules/@angular/' + dep + '/')), dep)
  }
  save('proof.json', {revision, integrity, lock: hash(lock), ...result})
  console.log('PASS installed compiler, unchanged input, ELF checksum', result.elf.sha256)
} else {
  throw Error('Expected prepare or compile')
}
