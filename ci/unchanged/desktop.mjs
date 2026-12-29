import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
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
  'zxcvbn', '@types/zxcvbn', '@types/node', 'path-browserify', 'esbuild', '@babel/core',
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
assert.equal(versions['zone.js'], '0.15.1')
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
  const cli = join(modules, '.bin/angular-nona')
  const plan = resolve('ci/unchanged/desktop-styles.json')
  const flags = resolve('ci/unchanged/desktop-preload.json')
  // OSS production build. Use the same public constant that DefinePlugin
  // injects into the preload. Do not import webpack or read the host env.
  const webpack = join(client,'apps/desktop/webpack.base.js')
  assert.equal(hash(webpack),'56245bc4788dabd4d8e79ec6e54d5a66b2c060376477f77f31a9464983dc06cb')
  assert.match(read(webpack), /BIT_ENVIRONMENT: JSON\.stringify\(NODE_ENV\)/)
  assert.ok(read(webpack).includes('path.resolve(__dirname, "src/package.json")'))
  assert.ok(read(join(client,'apps/desktop/src/main.ts')).includes('new ElectronMainMessagingService(this.windowMain, this.shell)'))
  assert.deepEqual(json(flags).defines, {BIT_ENVIRONMENT:'production'})
  const result = spawnSync(cli, ['client', 'build', '--project', 'desktop', '--tsconfig', config,
    '--style-plan', plan, '--preload-plan', flags, '--elf', '--source-locations'],
    {cwd: tools, stdio: ['ignore','inherit','pipe'], encoding:'utf8', maxBuffer:8 * 1024 * 1024,
      env: {...process.env, NODE_OPTIONS: '--max-old-space-size=11000'}})
  assert.deepEqual(fingerprint(), input)
  if (result.error) throw result.error
  process.stderr.write(result.stderr)
  // This is a negative link test. A compiler crash, generic error, skipped
  // entry point or unexpected executable must all fail the workflow.
  assert.equal(result.status, 2, 'Expected host requirements exit, got ' + (result.signal ?? result.status))
  assert.match(result.stderr, /Unsupported host requirements\. See requirements\.json/)
  assert.match(result.stderr, /apps\/desktop\/src\/app\/main\.ts:20:1 document\.addEventListener\("dragover"\)/)
  for (const file of ['platform','application','application.js','native.json']) {
    assert.ok(!existsSync(join(tools,'build',file)),file)
  }
  const graph = json(join(tools, 'build/inspection.json'))
  const missing = json(join(tools, 'build/requirements.json'))
  assert.equal(graph.nativeLink,'blocked')
  assert.equal(graph.elfBuild,'not attempted')
  assert.equal(missing.entry,entry)
  assert.equal(missing.elfRequested,true)
  assert.deepEqual(missing.input, graph.input)
  assert.deepEqual(missing.globals.map(({source,...site}) => site),graph.globals.filter(s => !s.adapter))
  assert.deepEqual(missing.globals.filter(s => s.module === 'apps/desktop/src/app/main.js')
    .map(s => [s.event,s.source]), [
      ['dragover',{file:entry,line:20,column:1}],
      ['drop',{file:entry,line:21,column:1}],
    ])
  assert.ok(missing.globals.some(s => s.key === 'ipc.platform.reloadProcess' &&
    s.source?.file === 'apps/desktop/src/app/app.component.ts' && s.source.line === 234))
  assert.ok(missing.imports.some(edge => edge.kind === 'node' && edge.specifier === 'crypto'))
  assert.ok(missing.imports.some(edge => edge.kind === 'binary' && edge.specifier.endsWith('.wasm')))
  const supported = new Set(['@angular/platform-browser','@angular/platform-browser/animations','zone.js'])
  assert.deepEqual(missing.imports,graph.externalImports.filter(edge => !edge.binding &&
    edge.kind !== 'stylesheet' && !supported.has(edge.specifier)))
  assert.equal(graph.entry, entry)
  assert.equal(graph.config, config)
  assert.equal(graph.ngcExit, 0)
  assert.equal(graph.preload.planSha256,hash(flags))
  assert.deepEqual(graph.preload.sources,json(flags).sources)
  const buildFlag = graph.preload.fields['ipc.platform.isDev']
  assert.equal(buildFlag.module,'apps/desktop/src/utils.ts')
  assert.equal(buildFlag.name,'isDev')
  assert.equal(buildFlag.value,false)
  assert.equal(graph.preload.target,'linux-x64')
  for (const field of ['isMacAppStore','isWindowsPortable','isWindowsStore']) {
    const flag = graph.preload.fields['ipc.platform.' + field]
    assert.equal(flag.target,'linux-x64')
    assert.equal(flag.module,'apps/desktop/src/main/platform-utils.main.ts')
    assert.equal(flag.value,false)
  }
  const device = graph.preload.fields['ipc.platform.deviceType']
  assert.equal(device.enumModule,'libs/common/src/enums/device-type.enum.ts')
  assert.equal(device.member,'LinuxDesktop')
  assert.equal(device.value,8)
  const version = graph.preload.fields['ipc.platform.versions.app']
  assert.deepEqual(version,{kind:'appVersion',module:'apps/desktop/src/platform/preload.ts',line:118,
    channel:'appVersion',handler:'apps/desktop/src/services/electron-main-messaging.service.ts',
    handlerLine:19,manifest:'apps/desktop/src/package.json',value:'2026.12.0'})
  const preloadSites = graph.globals.filter(site => site.adapter === 'preload')
  const launch = json(flags).launch
  const packaged = preloadSites.filter(site=>Object.hasOwn(launch,site.key))
  const platformService = 'apps/desktop/src/platform/services/electron-platform-utils.service.js'
  assert.deepEqual(packaged.map(s=>[s.module,s.key]),[
    ['apps/desktop/src/auth/login/desktop-login-component.service.js','ipc.platform.isAppImage'],
    [platformService,'ipc.platform.isAppImage'],[platformService,'ipc.platform.isSnapStore'],
    [platformService,'ipc.platform.isFlatpak'],
  ])
  for (const [key,names] of Object.entries(launch)) {
    const field = graph.preload.fields[key]
    assert.equal(field.kind,'launch')
    assert.ok(!Object.hasOwn(field,'value'))
    assert.deepEqual(field.checks.map(c=>c.key),names)
    assert.ok(!missing.globals.some(site=>site.key === key))
  }
  const versionSites = preloadSites.filter(site => site.key === 'ipc.platform.versions.app')
  assert.deepEqual(versionSites.map(s=>s.module),['apps/desktop/src/platform/services/electron-platform-utils.service.js'])
  assert.ok(!missing.globals.some(site => site.key === 'ipc.platform.versions.app'))
  assert.equal(preloadSites.filter(site => site.key === 'ipc.platform.isDev').length,6)
  assert.deepEqual(new Set(preloadSites.map(site=>site.key)),new Set(json(flags).fields))
  assert.ok(preloadSites.some(site => site.key === 'ipc.platform.isWindowsStore' &&
    site.module === 'apps/desktop/src/app/accounts/settings/general/startup-settings.js'))
  assert.ok(preloadSites.some(site => site.key === 'ipc.platform.deviceType' &&
    site.module === 'apps/desktop/src/platform/services/electron-platform-utils.service.js'))
  assert.ok(preloadSites.some(site => site.module === 'apps/desktop/src/app/main.js'))
  const unsupportedDrops = graph.globals.filter(site => !site.adapter && site.module === 'apps/desktop/src/app/main.js' &&
    site.key === 'document.addEventListener')
  assert.deepEqual(unsupportedDrops.map(site => site.event),['dragover','drop'])
  const eventSites = graph.globals.filter(site => site.adapter === 'event')
  const rxjs = eventSites.filter(site => site.rxjs)
  assert.deepEqual(rxjs.map(site=>[site.module,site.key,site.event]),[
    ['apps/desktop/src/app/accounts/settings-dialog.component.js','window','focus'],
    ['libs/vault/src/cipher-view/item-details/item-details-v2.component.js','window','resize'],
  ])
  assert.deepEqual(graph.globals.filter(site => site.module === 'libs/components/src/utils/scroll-direction.js' &&
    !site.adapter && ['window','document'].includes(site.key)).map(site=>site.key),
    ['document','window','window','document'])
  const hostValueSites = graph.globals.filter(site => site.adapter === 'hostValue')
  const navigatorSites = graph.globals.filter(site => site.adapter === 'navigator')
  const serviceModule = 'libs/angular/src/services/jslib-services.module.js'
  assert.deepEqual(hostValueSites.map(site=>[site.module,site.key]),[
    [serviceModule,'window'],[serviceModule,'document'],
  ])
  assert.deepEqual(navigatorSites.map(site=>[site.module,site.key]).sort(),[
    ['libs/common/src/platform/services/sdk/default-sdk.service.js','navigator.userAgent'],
    ['libs/common/src/platform/services/sdk/register-sdk.service.js','navigator.userAgent'],
    ...Array.from({length:3},()=>['libs/platform/src/services/browser-service.js','navigator.userAgent.indexOf']),
  ])
  assert.ok(eventSites.some(site => site.module === 'apps/desktop/src/app/app.component.js' &&
    site.key === 'window.onmousedown' && site.event === 'mousedown'))
  assert.ok(eventSites.some(site => site.module === 'apps/desktop/src/app/app.component.js' &&
    site.key === 'window.onscroll' && site.event === 'scroll' && site.subscribes))
  assert.ok(eventSites.some(site => site.module === 'libs/angular/src/services/modal.service.js' &&
    site.key === 'document.addEventListener' && site.event === 'keyup'))
  const treeSites = graph.globals.filter(site => ['children','lookup','typeGuard','focus'].includes(site.adapter))
  const focusSites = treeSites.filter(s => s.adapter === 'focus')
  const components = 'libs/components/src/'
  assert.deepEqual(focusSites.filter(s => s.module === components + 'filter-menu/filter-tree.component.js')
    .map(s => s.key),['document.activeElement','document.body','document.activeElement','document.body'])
  assert.deepEqual(focusSites.filter(s => s.module === components + 'layout/layout.component.js')
    .map(s => s.key),['document.documentElement','document.body','document.activeElement'])
  assert.ok(treeSites.some(s => s.module === components + 'input/autofocus.directive.js' &&
    s.key === 'document.hasFocus' && s.adapter === 'lookup'))
  const mediaSites = graph.globals.filter(site => site.adapter === 'media')
  const styleSites = graph.globals.filter(site => ['rootFont','pageClass'].includes(site.adapter))
  for (const service of ['libs/components/src/dialog/dialog.service.js','libs/angular/src/services/modal.service.js']) {
    assert.deepEqual(styleSites.filter(s => s.module === service && s.adapter === 'pageClass').map(s => s.key),
      ['document.body.classList.add','document.body.classList.remove'])
  }
  const fontHelper = 'libs/components/src/shared/root-font-size.js'
  assert.deepEqual(styleSites.filter(s => s.module === fontHelper).map(s => s.key),
    ['document','getComputedStyle','document.documentElement'])
  assert.ok(!missing.globals.some(s => s.module === fontHelper))
  assert.ok(missing.globals.some(s => s.module === 'libs/components/src/button-group/button-group.component.js' &&
    s.key === 'getComputedStyle'))
  const responsive = mediaSites.filter(s => s.module === 'libs/components/src/utils/responsive-utils.js')
  assert.equal(responsive.filter(s => s.guard).length,4)
  assert.deepEqual(responsive.filter(s => !s.guard).map(s => s.query),
    ['(min-width: {value}px)','(min-width: {value}px)'])
  const settings = 'apps/desktop/src/app/accounts/settings/search/'
  const guards = treeSites.filter(s => s.adapter === 'typeGuard')
  assert.deepEqual(guards.filter(s => s.module === settings + 'settings-search.component.js')
    .map(s => s.key), ['HTMLInputElement','Node'])
  assert.ok(guards.some(s => s.module === 'libs/components/src/dialog/dialog.service.js' &&
    s.key === 'HTMLElement'))
  // The type test and closest() are independent from text selection.
  const row = 'libs/vault/src/utils/row-activation.js'
  assert.ok(guards.some(s => s.module === row && s.key === 'Element'))
  assert.ok(graph.globals.some(s => s.module === row && s.key === 'window.getSelection' && !s.adapter))
  assert.deepEqual(treeSites.filter(s => s.module === settings + 'reveal-settings-row.js').map(s => s.key),
    ['document.getElementById','MutationObserver','document.getElementById','document.body'])
  assert.ok(treeSites.some(s => s.module === settings + 'settings-search.component.js' &&
    s.key === 'document.getElementById'))
  assert.ok(graph.scrollSites.some(s => s.module === settings + 'settings-search.component.js' && s.block === 'nearest'))
  assert.ok(graph.scrollSites.some(s => s.module === settings + 'reveal-settings-row.js' && s.block === 'center'))
  assert.ok(treeSites.some(s => s.key === 'document.activeElement'))
  const vault = 'apps/desktop/src/vault/app/vault-v3/vault.component.js'
  assert.ok(treeSites.some(site => site.module === vault && site.key === 'document.querySelectorAll'))
  assert.ok(treeSites.some(site => site.module === vault && site.key === 'document.querySelector'))
  assert.ok(graph.selectSites.some(site => site.module === vault && site.key === 'select'))
  assert.ok(graph.selectSites.some(site => site.module === 'libs/components/src/search/search.component.js'))
  assert.equal(treeSites.filter(site => site.key === 'document.querySelector' &&
    site.module === 'libs/components/src/a11y/router-focus-manager.service.js').length,2)
  // Check the real transformation on the original emitted modules in memory.
  // The remaining host requirements must stay visible, including the two
  // document subscriptions in the entry. Nothing in the app is executed.
  const babel = createRequire(join(tools,'package.json'))('@babel/core')
  const {hostReferences} = await import(pathToFileURL(join(modules,compat.name,'aot-graph.mjs')))
  // The default CLI refusal above remains mandatory. Check the opt-in
  // transformation separately on the original, untouched emitted entry.
  const mainName = 'apps/desktop/src/app/main.js'
  const policy = hostReferences(babel,read(join(output,mainName)),mainName,
    {timers:'./timers.js',viewport:'./viewport.js'},graph.preload,true)
  const optInDrops = policy.globals.filter(s => s.adapter === 'rejectDrop')
  assert.deepEqual(optInDrops.map(({adapter,...site}) => site),unsupportedDrops)
  assert.deepEqual(policy.globals.filter(s=>!s.adapter),[])
  assert.match(policy.code,/\.rejectExternalDrops\(\)/)
  assert.match(policy.code,/bootstrapModule\(AppModule,/)
  assert.deepEqual(hostReferences(babel,policy.code,mainName,undefined,graph.preload).globals,[])
  for (const name of new Set([...preloadSites,...eventSites,...treeSites,...mediaSites,...styleSites,
    ...hostValueSites,...navigatorSites].map(site => site.module))) {
    const before = read(join(output,name))
    const linked = hostReferences(babel,before,name,
      {timers:'./timers.js',viewport:'./viewport.js',launch:'./launch.js'},graph.preload,false,
      rxjs.some(site=>site.module===name))
    assert.deepEqual(linked.globals.filter(site=>site.rxjs).map(site=>site.event),
      rxjs.filter(site=>site.module===name).map(site=>site.event))
    const remaining = hostReferences(babel,linked.code,name,undefined,graph.preload)
    assert.deepEqual(remaining.globals.map(site => site.key),
      linked.globals.filter(site => !site.adapter).map(site => site.key))
    assert.equal(remaining.timerCalls.length,0)
    if (name === 'apps/desktop/src/app/main.js') {
      assert.match(linked.code,/if\s*\(\s*!\(false\)\s*\)/)
      assert.match(linked.code,/bootstrapModule\(AppModule,/)
    }
  }
  assert.ok(graph.partialLibraries.length > 0)
  assert.ok(graph.partialLibraries.every(lib => lib.declarations > 0))
  assert.ok(graph.applicationModules > 1000)
  assert.ok(graph.externalImports.some(i => i.module === 'apps/desktop/src/app/main.js' &&
    i.specifier === '@angular/platform-browser'))
  assert.ok(graph.externalImports.some(i => i.module === 'apps/desktop/src/app/oss.module.js' &&
    i.specifier === '@angular/platform-browser/animations'))
  const zoneImport = graph.externalImports.find(i => i.module === 'apps/desktop/src/app/app.module.js' &&
    i.specifier === 'zone.js')
  assert.equal(zoneImport?.kind, 'platform')
  // Inspect the original graph, including transitive package imports. A
  // binding candidate is not evidence of a linked or running Desktop.
  const nodeImports = graph.externalImports.filter(edge => edge.kind === 'node')
  const shared = nodeImports.filter(edge => edge.module === 'libs/common/src/platform/misc/utils.js')
  assert.ok(shared.some(edge => edge.specifier === 'path' && edge.syntax === 'import-statement' &&
    edge.binding === 'node:path'))
  assert.ok(shared.some(edge => edge.specifier === 'url' && edge.syntax === 'require-call' &&
    edge.binding === 'node:url'))
  assert.deepEqual([...new Set(nodeImports.map(edge => edge.binding).filter(Boolean))].sort(),
    ['node:buffer','node:events','node:path','node:stream','node:url','node:util'])
  assert.ok(nodeImports.some(edge => edge.specifier === 'crypto' && !edge.binding))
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
  const timers = graph.timerCalls.filter(site => site.module === 'apps/desktop/src/app/app.component.js' &&
    site.key.startsWith('window.'))
  assert.deepEqual(timers.map(site => site.key), ['window.clearTimeout','window.setTimeout'])
  assert.ok(timers.every(site => site.adapter === 'timer' && site.line > 0 && site.column > 0))
  const viewport = graph.globals.filter(site => site.adapter === 'viewport')
  assert.equal(viewport.filter(site => site.key === 'window.innerWidth').length,3)
  assert.deepEqual(viewport.filter(site => site.module.endsWith('/spotlight.service.js')).map(site => site.key),
    ['window.addEventListener','window.removeEventListener'])
  assert.ok(graph.globals.some(site => !site.adapter && site.key === 'window.getComputedStyle'))
  assert.ok(!existsSync(join(tools, 'build/source')))
  const js = name => read(join(output, 'apps/desktop/src/app', name + '.js'))
  assert.match(js('main'), /platformBrowser\(\)\.bootstrapModule\(AppModule,/)
  assert.match(js('app.module'), /\bOssModule\b/)
  assert.match(js('oss.module'), /\bBrowserAnimationsModule\b/)
  assert.match(js('main'), /provideZoneChangeDetection\(\)/)
  assert.match(js('main'), /ipc\.platform\.isDev/)
  assert.match(js('app.module'), /ɵɵdefineNgModule\(/)
  assert.match(js('app.module'), /import\s+['"]zone\.js['"]/)
  assert.match(js('app-routing.module'), /ɵɵdefineNgModule\(/)
  assert.match(js('app.component'), /ɵɵdefineComponent\(/)
  const emitted = readdirSync(output, {recursive: true}).filter(name => name.endsWith('.js')).sort()
  const digest = createHash('sha256')
  for (const name of emitted) digest.update(name + '\0' + hash(join(output, name)))
  const report = {...input, node: process.version, angular: versions['@angular/core'],
    nodeImports,
    zone: {version:versions['zone.js'], import:zoneImport, provider:'provideZoneChangeDetection'},
    typescript: versions.typescript, unchanged: true, ngcExit: graph.ngcExit, packageIntegrity: integrity,
    applicationModules: graph.applicationModules, dependencies: graph.dependencies,
    partialLibraries: graph.partialLibraries.length, externalImports: graph.externalImports.length,
    declarationsLinked: graph.partialLibraries.reduce((total, lib) => total + lib.declarations, 0),
    globals: graph.globals.length, timerCalls: graph.timerCalls.length, componentTimers: timers,
      viewport, preloadSites, preload:graph.preload, eventSites, unsupportedDrops, optInDrops, treeSites,
      selectSites:graph.selectSites, mediaSites, styleSites,
      hostValueSites, navigatorSites,
    scrollSites:graph.scrollSites,
    styles: styles.entries, styleSources: Object.keys(styles.sources).length,
    javascriptFiles: emitted.length, outputSha256: digest.digest('hex'),
    sourceMaps:true, nativeLink: graph.nativeLink, elfBuild:graph.elfBuild, cliExit:result.status,
    unresolvedImports:missing.imports.length, unresolvedGlobals:missing.globals.length,
    mappedGlobals:missing.globals.filter(s => s.source).length, elf:null, runtime: 'not tested'}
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
