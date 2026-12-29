import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {basename, join, resolve} from 'node:path'
import {createRequire} from 'node:module'
import {test} from 'node:test'
import {withLocations} from '../../workspace/requirements.mjs'
import {builtinBinding, checkLoaders, emittedOptions, globalUses, platformImport, projectBuiltin,
  declarationCount} from '../../aot-graph.mjs'

const tools = resolve(process.argv[2] ?? 'out/desktop-tools')
const require = createRequire(join(tools, 'package.json'))
const cli = process.argv[3] ? resolve(process.argv[3]) : join(tools, 'node_modules/angular-nona-compat/inspect-cli.mjs')
const native = resolve(cli,'../workspace-cli.mjs')

test('project aliases and platform imports', () => {
  const source = resolve('workspace')
  const output = resolve('out')
  const plain = emittedOptions({paths: {shared: ['./src/value.ts']}}, source, output)
  assert.equal(plain.paths.shared[0], join(output, 'src', 'value.js').replaceAll('\\', '/'))
  assert.equal(Object.hasOwn(plain, 'baseUrl'), false)
  const mapped = emittedOptions({baseUrl: join(source, 'src')}, source, output)
  assert.equal(mapped.baseUrl, join(output, 'src').replaceAll('\\', '/'))
  assert.throws(() => emittedOptions({paths: {x: ['../outside']}}, source, output), /outside workspace/)
  assert.throws(() => emittedOptions({baseUrl: resolve('other')}, source, output), /outside workspace/)
  assert.equal(platformImport('node:fs'), 'node')
  assert.equal(platformImport('@angular/platform-browser/animations'), 'platform')
  assert.equal(platformImport('electron'), 'platform')
  assert.equal(platformImport('./style.scss'), 'stylesheet')
  assert.equal(platformImport('./code.wasm'), 'binary')
  assert.equal(platformImport('@angular/core'), undefined)
})

test('only supported static imports bind to the Nona module table', () => {
  for (const name of ['events','path','stream','url','util','buffer']) {
    for (const spelling of [name, 'node:' + name]) {
      assert.equal(builtinBinding(spelling,'import-statement'),'node:' + name)
      assert.equal(builtinBinding(spelling,'require-call'),'node:' + name)
      assert.equal(builtinBinding(spelling,'dynamic-import'),undefined)
      assert.equal(builtinBinding(spelling,'require-resolve'),undefined)
    }
  }
  for (const name of ['fs','node:fs','child_process','buffer/','node:stream/web','util/types','./path','path-browserify']) {
    assert.equal(builtinBinding(name,'require-call'),undefined)
  }
})

test('a local TypeScript path takes precedence even with moduleSuffixes or missing output', () => {
  const ts = require('typescript')
  const dir = mkdtempSync(join(tools,'alias-check-'))
  try {
    const source = join(dir,'source')
    const aot = join(dir,'aot')
    mkdirSync(source)
    mkdirSync(aot)
    const config = {moduleResolution:ts.ModuleResolutionKind.Bundler,baseUrl:source,
      paths:{path:['./paths']},moduleSuffixes:['.linux','']}
    const pick = () => projectBuiltin(ts,'path',join(aot,'main.js'),config,source,aot)
    writeFileSync(join(source,'paths.linux.ts'),'export const label = 42')
    writeFileSync(join(aot,'paths.js'),'export const label = 0')
    assert.throws(pick,/missing AOT module for path mapped to paths\.linux\.ts/)
    writeFileSync(join(aot,'paths.linux.js'),'export const label = 42')
    assert.equal(pick(),join(aot,'paths.linux.js'))
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
})

test('unresolved runtime loaders stop the native link, including indirect require', () => {
  const babel = require('@babel/core')
  for (const code of ['require(name)','const load = require; load(name)','require.resolve("events")',
    'import(name)','import /* keep */ (name)','process.getBuiltinModule("path")',
    'process["getBuiltinModule"]("events")','const {getBuiltinModule: load} = process',
    'globalThis.require("events")','globalThis.process.getBuiltinModule("node:fs")',
    'const {require: load} = globalThis','const {getBuiltinModule} = globalThis.process']) {
    assert.throws(() => checkLoaders(babel,code,'entry.js'),/entry\.js:1:\d+: unsupported runtime loader/)
  }
  checkLoaders(babel,'function local(require) { return require(name) }','entry.js',true)
  checkLoaders(babel,'function local(globalThis) { return globalThis.require(name) }','entry.js',true)
  checkLoaders(babel,'const process = {getBuiltinModule(){}}; process.getBuiltinModule()','entry.js')
  const staticCalls = 'require("events"); import("./page.js")'
  checkLoaders(babel,staticCalls,'entry.js')
  assert.throws(() => checkLoaders(babel,staticCalls,'application.js',true),/unsupported runtime loader/)
})

test('partial declaration detection requires calls', () => {
  const babel = require('@babel/core')
  const count = text => declarationCount(babel, babel.parseSync(text, {configFile: false, babelrc: false}))
  assert.equal(count('/* i0.ɵɵngDeclareComponent({}) */ const s = "ɵɵngDeclareFactory";'), 0)
  assert.equal(count('i0.ɵɵngDeclareComponent({}); ɵɵngDeclareFactory({});'), 2)
})

test('report free references only, including computed and optional access', () => {
  const code = [
    'function f(window) { return window.location }',
    'const text = "ipc.platform.foo"; const obj = {document: true};',
    'window?.innerWidth; ipc.platform.reloadProcess(); document["title"];',
  ].join('\n')
  const sites = globalUses(require('@babel/core'), code, 'app.js')
  assert.deepEqual(sites.map(s => s.key), ['window.innerWidth', 'ipc.platform.reloadProcess', 'document[computed]'])
  assert.ok(sites.every(s => s.module === 'app.js' && s.line === 3))
})

test('map only exact columns inside the staged application', () => {
  const dir = mkdtempSync(join(tools, 'locations-'))
  try {
    const source = join(dir,'source')
    const aot = join(dir,'aot')
    mkdirSync(source)
    mkdirSync(aot)
    writeFileSync(join(source,'main.ts'),'window.print()')
    writeFileSync(join(dir,'external.ts'),'window.print()')
    for (const [module,file] of [['main.js','../source/main.ts'],['other.js','../external.ts']]) {
      writeFileSync(join(aot,module+'.map'),JSON.stringify({
        version:3, sources:[file], names:[], mappings:'AAAA',
      }))
    }
    const site = {module:'main.js',line:1,column:1,key:'window.print'}
    const unmapped = [{...site,column:2},{...site,line:2},{...site,module:'other.js'},{...site,module:'absent.js'}]
    assert.deepEqual(withLocations([site,...unmapped],{aot,source}),
      [{...site,source:{file:'main.ts',line:1,column:1}},...unmapped])
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
})

// Importing Electron brings in ambient Node declarations even with types: [].
// Keep the standalone aliases and the Electron runtime refusal in independent
// workspaces so each application is valid input to Angular's type checker.
test('standalone project aliases, preserved inputs and output, no application execution', () => inspectStandalone(false))
test('standalone Electron import, exact native diagnostics and preserved inputs', () => inspectStandalone(true))

function inspectStandalone(electron) {
  const dir = mkdtempSync(join(tools, 'inspect-test-'))
  const client = join(dir, 'client')
  const data = {
    'angular.json': {projects: {sample: {projectType: 'application', targets: {
      build: {options: {browser: 'src/main.ts', tsConfig: 'tsconfig.app.json'}},
    }}}},
    'package.json': {name: 'sample', private: true},
    'package-lock.json': {packages: Object.fromEntries(['typescript', '@angular/core',
      '@angular/compiler', '@angular/compiler-cli'].map(dep => ['node_modules/' + dep,
      {version: require(dep + '/package.json').version}]))},
    'tsconfig.json': {compilerOptions: {module: 'ESNext', target: 'ES2022', strict: true, types: [],
      moduleResolution: 'bundler', experimentalDecorators: true, skipLibCheck: true,
      baseUrl: './src', paths: {'@shared/value': ['./value.ts'],path:['./value.ts']}}},
    'tsconfig.app.json': {extends: './tsconfig.json', files: ['src/main.ts'],
      angularCompilerOptions: {strictTemplates: true}},
    'src/main.ts': [
      'import {Component} from "@angular/core";',
      'import {UpperCasePipe} from "@angular/common";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      'import {title} from "@shared/value";',
      'import {suffix} from "shared/suffix";',
      electron ? 'import {title as mapped} from "./value";' : 'import {title as mapped} from "path";',
      electron ? 'import {local} from "./events";' : 'import {local} from "events";',
      '@Component({standalone:true, imports:[UpperCasePipe], selector:"app-root", templateUrl:"./page.html",styleUrl:"./page.css"})',
      'class App { title = title + suffix + mapped + local; }',
      'if (typeof document === "undefined") throw new Error("Do not run this application");',
      'document.addEventListener("drop", event => event.preventDefault());',
      'void bootstrapApplication(App);',
    ].join('\n'),
    'src/page.html': '<main>{{ title | uppercase }}</main>',
    'src/page.css': 'main { padding: 12px; }',
    'src/value.ts': ['export const title = "Пример";', electron ? 'import "electron";' : '',
      ...Array(22).fill('  window.print();')].join('\r\n'),
    'src/shared/suffix.ts': 'export const suffix = "!";',
    'src/events.ts': 'export const local = "local";',
  }
  const output = label => basename(dir) + '-' + label
  const run = (out, cwd = tools) => spawnSync(process.execPath, [cli, client, output(out)],
    {cwd, encoding: 'utf8', timeout: 60000})
  function snapshot() {
    return readdirSync(client, {recursive: true, withFileTypes: true}).filter(item => item.isFile())
      .map(item => join(item.parentPath, item.name)).sort().map(file => [file, readFileSync(file, 'utf8')])
  }
  try {
    mkdirSync(join(client, 'src/shared'), {recursive: true})
    for (const [path, obj] of Object.entries(data)) {
      writeFileSync(join(client, path), typeof obj === 'string' ? obj : JSON.stringify(obj))
    }
    const before = snapshot()
    assert.match(run('nested', client).stderr, /outside the application/)
    const result = run('result')
    assert.equal(result.status, 0, result.stderr)
    const read = path => readFileSync(join(tools, output('result'), path), 'utf8')
    const receipt = read('inspection.json')
    const graph = JSON.parse(receipt)
    assert.equal(graph.entry, 'src/main.ts')
    assert.equal(graph.applicationModules, 4)
    assert.ok(!graph.externalImports.some(dep => ['path','events'].includes(dep.specifier)))
    assert.equal(graph.externalImports.some(dep => dep.specifier === 'electron'),electron)
    assert.ok(graph.partialLibraries.some(lib =>
      lib.module.startsWith('node_modules/@angular/common/') && lib.declarations > 0))
    assert.ok(graph.globals.some(r => r.key === 'document'))
    assert.ok(graph.externalImports.some(r => r.specifier === '@angular/platform-browser'))
    assert.match(read('aot/src/main.js'), /ɵɵdefineComponent\(/)
    assert.match(read('aot/src/main.js'), /padding:\s*12px/)
    assert.match(run('result').stderr, /new output folder/)
    assert.equal(read('inspection.json'), receipt)
    assert.deepEqual(snapshot(), before)
    const link = label => spawnSync(process.execPath, [native,client,output(label),'--source-locations'],
      {cwd:tools, encoding:'utf8', timeout:60000})
    const attempt = link('blocked')
    assert.ifError(attempt.error)
    assert.equal(attempt.status, 2, attempt.stderr)
    assert.match(attempt.stderr, /src\/main\.ts:11:1 document\.addEventListener\("drop"\)/)
    assert.equal(attempt.stderr.match(/window\.print/g)?.length, electron ? 17 : 18)
    const blocked = join(tools, output('blocked'))
    const problem = JSON.parse(readFileSync(join(blocked,'requirements.json'), 'utf8'))
    assert.equal(problem.entry,'src/main.ts')
    assert.equal(problem.elfRequested,false)
    assert.deepEqual(problem.imports.map(dep => dep.specifier),electron ? ['electron'] : [])
    assert.equal(problem.globals.length, 24)
    assert.equal(problem.globals.filter(s => s.key === 'window.print').length, 22)
    assert.deepEqual(problem.globals.at(-1).source,{file:'src/value.ts', line:24, column:3})
    assert.deepEqual(problem.globals.find(s => s.event === 'drop').source,
      {file:'src/main.ts', line:11, column:1})
    assert.equal(JSON.parse(readFileSync(join(blocked,'inspection.json'),'utf8')).nativeLink, 'blocked')
    assert.ok(!JSON.stringify(problem).includes(tools))
    for (const file of ['source','application','application.js','native.json','platform']) {
      assert.ok(!existsSync(join(blocked,file)),file)
    }
    assert.deepEqual(snapshot(), before)
    writeFileSync(join(client, 'src/events.ts'), data['src/events.ts'] +
      '\nexport type {TreeNode} from "angular-nona-compat/src/tree";')
    assert.match(run('erased').stderr, /src\/events\.ts:2: unexpected native import/)
    writeFileSync(join(client, 'src/events.ts'), data['src/events.ts'])
    writeFileSync(join(client, 'package.json'), JSON.stringify({dependencies: {'angular-nona-compat': '*'}}))
    assert.match(run('leaked').stderr, /external toolchain/)
    assert.equal(link('invalid').status, 1)
    assert.ok(!existsSync(join(tools, output('invalid'), 'requirements.json')))
  } finally {
    for (const label of ['result', 'leaked', 'erased','blocked','invalid']) {
      rmSync(join(tools, output(label)), {recursive: true, force: true})
    }
    rmSync(dir, {recursive: true, force: true})
  }
}
