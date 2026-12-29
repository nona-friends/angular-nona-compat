import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {buildProfile} from './lock.mjs'

const revision = '6fdd01bf2bdcee11012e77942ebdff66062b3296'
const entry = 'apps/desktop/src/app/main.ts'
const config = 'apps/desktop/tsconfig.renderer.json'
const tools = resolve('out/desktop-tools')
const client = join(tools, 'client')
const read = file => readFileSync(file, 'utf8')
const json = file => JSON.parse(read(file))
const save = (name, value) => writeFileSync(join(tools, name),
  JSON.stringify(value, null, 2) + '\n', {flag: 'wx'})
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const names = [
  '@angular/core', '@angular/common', '@angular/compiler', '@angular/compiler-cli',
  '@angular/animations', '@angular/platform-browser', '@angular/forms', '@angular/router',
  '@angular/cdk', 'typescript', 'rxjs', 'tslib', 'zone.js', '@bitwarden/sdk-internal',
  '@bufbuild/protobuf', '@microsoft/signalr', '@microsoft/signalr-protocol-msgpack',
  '@ng-select/ng-select', 'big-integer', 'buffer', 'core-js', 'electron', 'jszip',
  'lunr', '@types/lunr', 'ngx-toastr', 'node-forge', '@types/node-forge', 'oauth4webapi',
  'papaparse', '@types/papaparse', 'semver', '@types/semver', 'tldts', 'type-fest',
  'zxcvbn', '@types/zxcvbn', '@types/node', 'esbuild', '@babel/core',
  'sass', 'postcss', 'postcss-import', 'postcss-nested', 'tailwindcss', '@tailwindcss/container-queries', 'autoprefixer',
]

function fingerprint() {
  const git = (...args) => execFileSync('git', args, {cwd: client, encoding: 'utf8'}).trim()
  assert.equal(git('rev-parse', 'HEAD'), revision)
  assert.equal(git('status', '--porcelain', '--untracked-files=all', '--ignored'), '')
  assert.equal(existsSync(join(client, 'bitwarden_license')), false)
  const lock = hash(join(client, 'package-lock.json'))
  assert.equal(lock, 'b398c68bc30b8fab1009d744e119374851b89d24788a92cf5ded8769101d5300')
  const options = json(join(client, 'angular.json')).projects.desktop.architect.build.options
  assert.equal(options.main, entry)
  assert.equal(hash(join(client, entry)), '3e50310dd980b113e8a7ca80749c6ac11ac7153044f717c4a890da598654f67f')
  assert.match(read(join(client, 'apps/desktop/webpack.config.js')), /tsconfig\.renderer\.json/)
  assert.equal(json(join(client, config)).angularCompilerOptions.strictTemplates, true)
  const tree = createHash('sha256')
  let files = 0
  function walk(dir) {
    const entries = readdirSync(join(client, dir), {withFileTypes: true})
    for (const item of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      if (!dir && item.name === '.git') continue
      const path = dir + item.name
      assert.ok(item.isFile() || item.isDirectory(), 'Unexpected input type: ' + path)
      tree.update(path + '\0')
      if (item.isDirectory()) walk(path + '/')
      else {
        tree.update(hash(join(client, path)))
        files++
      }
    }
  }
  walk('')
  return {revision, entry, config, lock, files, treeSha256: tree.digest('hex')}
}

const input = fingerprint()
const profile = buildProfile(json(join(client, 'package-lock.json')), names)
const versions = profile.manifest.dependencies
for (const name of ['@angular/core', '@angular/compiler', '@angular/compiler-cli']) {
  assert.equal(versions[name], '21.2.20')
}
assert.equal(versions.typescript, '5.9.3')
const stage = process.argv[2]
const compat = json('package.json')
const archive = compat.name + '-' + compat.version + '.tgz'
if (stage === 'prepare') {
  execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--pack-destination', tools], {stdio: 'inherit'})
}
const integrity = 'sha512-' + createHash('sha512').update(readFileSync(join(tools, archive))).digest('base64')
const spec = 'file:' + archive
profile.manifest.dependencies[compat.name] = spec
profile.lock.packages['node_modules/' + compat.name] = {
  version: compat.version, resolved: spec, integrity, bin: compat.bin,
}
if (stage === 'prepare') {
  save('input.json', input)
  save('package.json', profile.manifest)
  save('package-lock.json', profile.lock)
  console.log('Pinned compiler inputs', input, names.length, 'direct dependencies')
} else if (stage === 'compile') {
  assert.deepEqual(input, json(join(tools, 'input.json')))
  assert.deepEqual(profile.lock, json(join(tools, 'package-lock.json')))
  const modules = join(tools, 'node_modules')
  for (const [name, version] of Object.entries(versions)) {
    assert.equal(json(join(modules, name, 'package.json')).version,
      name === compat.name ? compat.version : version, name)
  }
  assert.equal(existsSync(join(modules, 'electron/dist')), false)
  // Resolve the workspace type import in preload. No native module is loaded.
  const types = join(modules, '@bitwarden/desktop-napi')
  mkdirSync(types)
  copyFileSync(join(client, 'apps/desktop/desktop_native/napi/index.d.ts'), join(types, 'index.d.ts'))
  const output = join(tools, 'build/aot')
  const cli = join(modules, '.bin/angular-nona-inspect')
  const plan = resolve('ci/unchanged/desktop-styles.json')
  const result = spawnSync(cli, ['client', 'build', '--project', 'desktop', '--tsconfig', config, '--style-plan', plan],
    {cwd: tools, stdio: 'inherit', env: {...process.env, NODE_OPTIONS: '--max-old-space-size=11000'}})
  assert.deepEqual(fingerprint(), input)
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'Desktop inspection exit ' + (result.signal ?? result.status))
  const graph = json(join(tools, 'build/inspection.json'))
  assert.equal(graph.entry, entry)
  assert.equal(graph.config, config)
  assert.equal(graph.ngcExit, 0)
  assert.ok(graph.partialLibraries.length > 0)
  assert.ok(graph.partialLibraries.every(lib => lib.declarations > 0))
  assert.ok(graph.applicationModules > 1000)
  assert.ok(graph.externalImports.some(i => i.module === 'apps/desktop/src/app/main.js' &&
    i.specifier === '@angular/platform-browser'))
  assert.equal(graph.externalImports.filter(i => i.module === 'apps/desktop/src/app/main.js' &&
    i.kind === 'stylesheet').length, 2)
  const styles = json(join(tools,'build/styles.json'))
  assert.equal(styles.planSha256,hash(plan))
  assert.equal(styles.imports.length,2)
  assert.deepEqual(styles.entries.map(e => e.name), [
    'apps/desktop/src/scss/styles.scss','apps/desktop/src/scss/tailwind.css',
  ])
  assert.deepEqual(styles.entries[0].pipeline, ['sass','postcss-import'])
  assert.deepEqual(styles.entries[1].pipeline, ['postcss-import','postcss-nested','tailwindcss','autoprefixer'])
  for (const key of json(plan).dependencies) assert.equal(styles.versions[key],versions[key])
  assert.ok(styles.content.includes('apps/desktop/src/**/*.{html,ts,mdx}'))
  assert.ok(styles.content.includes('libs/components/src/**/*.{html,ts,mdx}'))
  for (const [name,digest] of Object.entries(styles.sources)) {
    assert.equal(hash(join(name.startsWith('node_modules/') ? tools : client,name)),digest,name)
  }
  assert.ok(styles.sources['node_modules/@angular/cdk/overlay-prebuilt.css'])
  assert.ok(styles.sources['libs/components/src/tw-theme.css'])
  const generated = styles.entries.map(({sha256},index) => {
    const css = join(tools,'build/styles',index+'.css')
    assert.equal(hash(css),sha256)
    return read(css)
  })
  assert.match(generated[0],/\.cdk-overlay-container\b/)
  assert.match(generated[1],/\.tw-flex-col\s*\{/)
  assert.match(generated[1],/\.tw-p-4\s*\{/)
  assert.match(generated[1],/\.tw-bg-background-alt\s*\{/)
  assert.doesNotMatch(generated.join('\n'),/@(?:tailwind|import|apply)\b/i)
  assert.ok(graph.globals.some(i => i.module === 'apps/desktop/src/app/app.component.js' &&
    i.key === 'ipc.platform.reloadProcess'))
  const timers = graph.timerCalls.filter(site => site.module === 'apps/desktop/src/app/app.component.js')
  assert.deepEqual(timers.map(site => site.key), ['setTimeout','window.clearTimeout','window.setTimeout'])
  assert.ok(timers.every(site => site.adapter === 'timer' && site.line > 0 && site.column > 0))
  const viewport = graph.globals.filter(site => site.adapter === 'viewport')
  assert.equal(viewport.filter(site => site.key === 'window.innerWidth').length,3)
  assert.deepEqual(viewport.filter(site => site.module === 'libs/components/src/dialog/dialog.service.js')
    .map(site => [site.key, !!site.guard]), [['window',true],['window.addEventListener',false]])
  assert.deepEqual(viewport.filter(site => site.module.endsWith('/spotlight.service.js')).map(site => site.key),
    ['window.addEventListener','window.removeEventListener'])
  assert.ok(graph.globals.some(site => !site.adapter && site.key === 'window.getComputedStyle'))
  assert.ok(!existsSync(join(tools, 'build/source')))
  const js = name => read(join(output, 'apps/desktop/src/app', name + '.js'))
  assert.match(js('main'), /platformBrowser\(\)\.bootstrapModule\(AppModule,/)
  assert.match(js('main'), /provideZoneChangeDetection\(\)/)
  assert.match(js('app.module'), /ɵɵdefineNgModule\(/)
  assert.match(js('app-routing.module'), /ɵɵdefineNgModule\(/)
  assert.match(js('app.component'), /ɵɵdefineComponent\(/)
  const emitted = readdirSync(output, {recursive: true}).filter(name => name.endsWith('.js')).sort()
  const digest = createHash('sha256')
  for (const name of emitted) digest.update(name + '\0' + hash(join(output, name)))
  const report = {...input, node: process.version, angular: versions['@angular/core'],
    typescript: versions.typescript, unchanged: true, ngcExit: graph.ngcExit, packageIntegrity: integrity,
    applicationModules: graph.applicationModules, dependencies: graph.dependencies,
    partialLibraries: graph.partialLibraries.length, externalImports: graph.externalImports.length,
    declarationsLinked: graph.partialLibraries.reduce((total, lib) => total + lib.declarations, 0),
    globals: graph.globals.length, timerCalls: graph.timerCalls.length, componentTimers: timers,
    viewport,
    styles: styles.entries, styleSources: Object.keys(styles.sources).length,
    javascriptFiles: emitted.length, outputSha256: digest.digest('hex'),
    nativeLink: 'not tested', runtime: 'not tested'}
  save('receipt.json', report)
  const keys = new Map()
  for (const ref of graph.globals) keys.set(ref.key, (keys.get(ref.key) ?? 0) + 1)
  console.log('Most frequent references in emitted application JS',
    [...keys].sort((a, b) => b[1] - a[1]).slice(0, 20))
  console.log('External dependencies', [...new Set(graph.externalImports.map(i => i.specifier))].sort())
  console.log(report)
} else {
  throw Error('Expected prepare or compile')
}
