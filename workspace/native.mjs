import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {copyFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {inspectGraph} from '../aot-graph.mjs'
import {NativeRequirementsError, withLocations} from './requirements.mjs'
import {launchModule} from './target.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const inputName = item => typeof item === 'string' ? item : item.input

// Keep Angular's scheduling provider and the application's own Zone runtime.
// Suppress browser adapters before the ESM entry installs its common patches.
const disabledPatches = [
  'legacy', 'requestAnimationFrame', 'blocking', 'EventTarget', 'MutationObserver',
  'IntersectionObserver', 'FileReader', 'on_property', 'customElements', 'XHR',
  'geolocation', 'PromiseRejectionEvent',
]

// Only accept pinned FESM builds in the Angular peer range for this row.
function zoneRuntime({require, source}, major) {
  const manifest = require.resolve('zone.js/package.json')
  const {version, module} = JSON.parse(readFileSync(manifest, 'utf8'))
  const lock = JSON.parse(readFileSync(join(source, 'package-lock.json'), 'utf8'))
  const pinned = lock.packages['node_modules/zone.js']?.version
  const supported = major === '18' ? ['0.14.10'] : Number(major) < 21 ? ['0.15.1'] : ['0.15.1', '0.16.1']
  if (version !== pinned || !supported.includes(version) || module !== './fesm2015/zone.js') {
    throw Error('Unsupported zone.js runtime for Angular ' + major + ': lock ' + pinned +
      ', installed ' + version + ', expected ' + supported.join(' or ') + ' at ./fesm2015/zone.js')
  }
  return {path: join(dirname(manifest), module), version}
}

function buildBridge(output, ngc, major, sheets, zone, animations, hostProviders) {
  const platform = join(output, 'platform')
  mkdirSync(join(platform, 'src'), {recursive: true})
  mkdirSync(join(platform, 'workspace'))
  for (const file of ['src/controls.ts', 'src/native.ts', 'src/scene.ts', 'src/runtime.ts', 'src/tree.ts',
    'workspace/css.ts', 'workspace/bridge.ts', 'workspace/presentation.ts', 'workspace/timers.ts',
    'workspace/viewport.ts', 'workspace/lookup.ts', 'workspace/media-query.mjs',
    ...animations ? ['workspace/animations.ts', 'workspace/opacity-player.ts'] : []]) {
    copyFileSync(join(root, file), join(platform, file))
  }
  const scheduler = join(platform, 'src/scheduling.ts')
  if (zone && Number(major) < 21) {
    // Angular 18–20 already install NgZone by default. Leave the application's
    // providers in control, including an explicit opt-out of Zone scheduling.
    writeFileSync(scheduler, 'export const scheduling = [];\nexport function configurePlatform() {}\n')
  } else {
    copyFileSync(join(root, 'matrix', major, 'scheduling.ts'), scheduler)
  }
  const adapter = Number(major) < 21 ? 'module-legacy.ts' : 'module-current.ts'
  copyFileSync(join(root, 'workspace', adapter), join(platform, 'workspace/module.ts'))
  writeFileSync(join(platform, 'workspace/sheets.ts'),
    'export const sheets: string[] = ' + JSON.stringify(sheets.map(s => s.css)) + ';\n' +
    'export const hostProviders = ' + hostProviders + ';\n')
  const config = join(platform, 'tsconfig.json')
  writeFileSync(config, JSON.stringify({
    compilerOptions: {strict: true, allowJs: true, target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler',
      experimentalDecorators: true, types: [], skipLibCheck: true, rootDir: '.', outDir: './out'},
    angularCompilerOptions: {compilationMode: 'full', strictTemplates: true},
    files: ['workspace/bridge.ts', ...animations ? ['workspace/animations.ts'] : []],
  }))
  execFileSync(process.execPath, [ngc, '-p', config], {cwd: platform, stdio: 'inherit'})
  return {directory: join(platform, 'out'), bridge: join(platform, 'out/workspace/bridge.js')}
}

export async function buildNative({graphInput, report, options, values, output, ngc, prepared}) {
  const major = report.versions['@angular/core'].split('.')[0]
  if (!['18', '19', '20', '21', '22'].includes(major)) throw Error('Unsupported Angular major ' + major)
  const version = report.versions['@angular/core']
  for (const dep of ['@angular/compiler', '@angular/compiler-cli', '@angular/common', '@angular/platform-browser']) {
    const installed = report.versions[dep]
    if (installed !== version) throw Error(dep + ': expected Angular ' + version + ', installed ' + installed)
  }
  const blocked = report.externalImports.filter(dep =>
    !(dep.kind === 'node' && dep.binding) &&
    !['@angular/platform-browser', '@angular/platform-browser/animations', 'zone.js'].includes(dep.specifier) &&
    !(dep.kind === 'stylesheet' && prepared.summary.imports.some(i =>
      i.module === dep.module && i.specifier === dep.specifier)))
  const viewportSites = report.globals.filter(site => site.adapter === 'viewport')
  const mediaSites = report.globals.filter(site => site.adapter === 'media')
  const styleSites = report.globals.filter(site => ['rootFont','pageClass'].includes(site.adapter))
  const preloadSites = report.globals.filter(site => site.adapter === 'preload')
  const eventSites = report.globals.filter(site => site.adapter === 'event')
  const dropSites = report.globals.filter(site => site.adapter === 'rejectDrop')
  const hostValueSites = report.globals.filter(site => site.adapter === 'hostValue')
  const navigatorSites = report.globals.filter(site => site.adapter === 'navigator')
  const treeSites = report.globals.filter(site => ['lookup','children','typeGuard','focus'].includes(site.adapter))
  const unresolved = report.globals.filter(site => !site.adapter)
  if (blocked.length || unresolved.length) {
    throw new NativeRequirementsError({
      entry:report.entry, input:report.input, elfRequested:!!values.elf,
      imports:blocked,
      globals:values['source-locations'] ? withLocations(unresolved,graphInput) : unresolved,
    },graphInput.emitted)
  }
  if (graphInput.gtkRejectDrops && dropSites.length !== 2) {
    throw Error('--gtk-reject-drops requires the final dragover and drop cancellation pair in the application entry')
  }
  const dropPolicy = dropSites.length ? 'gtk-reject-external' : undefined
  const skipped = new Set(values['skip-script'] ?? [])
  const scripts = (options.scripts ?? []).map(inputName)
  for (const name of scripts) {
    if (!skipped.has(name)) throw Error('Browser script requires an explicit --skip-script ' + name)
  }
  for (const name of skipped) {
    if (!scripts.includes(name)) throw Error('Unknown --skip-script ' + name)
    console.warn('Skipping browser script:', name)
  }
  const polyfills = [options.polyfills ?? []].flat()
  for (const item of polyfills) {
    if (item !== 'zone.js') throw Error('Unsupported polyfill: ' + item)
  }
  const styles = prepared.sheets
  const zone = polyfills.length || report.externalImports.some(dep => dep.specifier === 'zone.js')
    ? zoneRuntime(graphInput, major) : null
  const animations = report.externalImports.some(dep => dep.specifier === '@angular/platform-browser/animations')
  if (animations) {
    const lock = JSON.parse(readFileSync(join(graphInput.source, 'package-lock.json'), 'utf8'))
    const pinned = lock.packages['node_modules/@angular/animations']?.version
    if (version !== '21.2.20' || pinned !== version ||
        graphInput.require('@angular/animations/package.json').version !== version) {
      throw Error('Native BrowserAnimationsModule requires matching Angular 21.2.20 and locked @angular/animations')
    }
  }
  report.nativeLink = 'linking'
  const platform = buildBridge(output, ngc, major, styles, zone, animations, hostValueSites.length > 0)
  platform.entryCode = prepared.linked
  platform.hostModules = new Set([...report.timerCalls,...report.globals].map(site => site.module))
  platform.rxjsModules = new Set(eventSites.filter(site => site.rxjs).map(site => site.module))
  const start = []
  const launch = launchModule(report.preload,preloadSites)
  if (launch) {
    platform.launch = join(platform.directory,'launch.js')
    writeFileSync(platform.launch,launch,{flag:'wx'})
    start.push('import "./launch.js";')
  }
  const versions = {...report.versions}
  if (animations) {
    platform.animations = join(platform.directory, 'workspace/animations.js')
    versions['@angular/animations'] = version
  }
  if (zone) {
    platform.zone = zone.path
    versions['zone.js'] = zone.version
    if (polyfills.length) start.push('import "zone.js";')
  }
  if (start.length) {
    platform.polyfill = join(platform.directory, 'polyfill.js')
    writeFileSync(platform.polyfill,start.join('\n') + '\n',{flag:'wx'})
  }
  const {code, dependencies, application, builtins} = await inspectGraph(graphInput, platform)
  const window = {title: report.project, width: 640, height: 640}
  const {scrollSites} = report
  if (scrollSites.length || eventSites.some(site => site.event === 'scroll' && site.subscribes)) {
    window.scroll = {minWidth:0}
  }
  const preamble = platform.zone ? disabledPatches.map(name =>
    'globalThis.__Zone_disable_' + name + '=true;\n').join('') : ''
  const policy = dropPolicy ? readFileSync(join(root,'workspace/gtk-drop-policy.mjs'),'utf8') + '\n' : ''
  const selectSites = report.selectSites
  let selection = selectSites.length ? readFileSync(join(root,'workspace/gtk-select.mjs'),'utf8') + '\n' : ''
  if (policy && selection) selection = selection.replace("import {define} from 'nona:ffi'",'')
  const js = policy + selection + 'const nativeHost=process.getBuiltinModule("nona:gui");\nconst nativeOptions=' +
    JSON.stringify(window) + ';\n' + preamble + code
  writeFileSync(join(output, 'application.js'), js, {flag: 'wx'})
  report.nativeLink = 'linked'
  const result = {project: report.project, versions, input: report.input,
    entry: report.entry, window, application, dependencies, builtins, timerCalls: report.timerCalls, viewportSites,
    preload:report.preload, preloadSites, eventSites, treeSites, scrollSites, mediaSites, styleSites,
    ...(dropPolicy ? {dropPolicy, dropSites} : {}),
    hostValueSites, navigatorSites, selectSites,
    styles: styles.map(({name, css}) => ({name, sha256: sha(css)})), skippedScripts: scripts,
    skippedPolyfills: [], polyfills, jsSha256: sha(js), runtime: 'not tested', elf: null}
  console.log('Linked AOT and native renderer:', result.entry, application.length, 'application modules')
  if (values.elf) {
    report.elfBuild = 'building'
    const target = join(output, 'out', major)
    mkdirSync(target, {recursive: true})
    const esm = !!(policy || selection)
    copyFileSync(join(output, 'application.js'), join(target, esm ? 'probe.mjs' : 'probe.js'))
    execFileSync('bash', [join(root, 'ci/build-elf.sh'), major, ...(esm ? ['module'] : [])],
      {cwd: output, stdio: 'inherit'})
    const binary = join(output, 'application')
    copyFileSync(join(target, 'probe'), binary)
    result.elf = {target: 'linux-x64', sha256: sha(readFileSync(binary))}
    report.elfBuild = 'built'
    console.log('Linux x64 ELF:', binary, result.elf.sha256)
  }
  return result
}
