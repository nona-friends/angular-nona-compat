import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {basename, join, resolve} from 'node:path'
import {createRequire} from 'node:module'
import {test} from 'node:test'
import {emittedOptions, globalUses, platformImport, declarationCount} from '../../aot-graph.mjs'
import {unstagedDigest} from '../../workspace/compile.mjs'

const tools = resolve(process.argv[2] ?? 'out/desktop-tools')
const require = createRequire(join(tools, 'package.json'))
const cli = process.argv[3] ? resolve(process.argv[3]) : join(tools, 'node_modules/angular-nona-compat/inspect-cli.mjs')

test('installed dependencies, caches and old output are checked even outside the AOT copy', () => {
  const root = mkdtempSync(join(tools,'unstaged-'))
  const digest = () => {
    const check = unstagedDigest()
    for (const item of readdirSync(root,{withFileTypes:true})) check.visit(join(root,item.name),item)
    return check.finish()
  }
  try {
    for (const name of ['dist','.angular','node_modules']) {
      const path = join(root,name)
      const initial = digest()
      mkdirSync(path)
      const empty = digest()
      assert.notEqual(empty,initial)
      const data = Buffer.alloc(256 * 1024 + 1)
      writeFileSync(join(path,'generated'),data)
      const added = digest()
      assert.notEqual(added,empty)
      data[data.length - 1] = 1
      writeFileSync(join(path,'generated'),data)
      assert.notEqual(digest(),added)
      rmSync(join(path,'generated'))
      assert.equal(digest(),empty)
    }
  } finally {
    rmSync(root,{recursive:true,force:true})
  }
})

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

test('ordinary standalone application, preserved inputs and output, no application execution', () => {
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
      baseUrl: './src', paths: {'@shared/value': ['./value.ts']}}},
    'tsconfig.app.json': {extends: './tsconfig.json', files: ['src/main.ts'],
      angularCompilerOptions: {strictTemplates: true}},
    'src/main.ts': [
      'import {Component} from "@angular/core";',
      'import {UpperCasePipe} from "@angular/common";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      'import {title} from "@shared/value";',
      'import {suffix} from "shared/suffix";',
      '@Component({standalone:true, imports:[UpperCasePipe], selector:"app-root", templateUrl:"./page.html",styleUrl:"./page.css"})',
      'class App { title = title + suffix; }',
      'if (typeof document === "undefined") throw new Error("Do not run this application");',
      'void bootstrapApplication(App);',
    ].join('\n'),
    'src/page.html': '<main>{{ title | uppercase }}</main>',
    'src/page.css': 'main { padding: 12px; }',
    'src/value.ts': 'export const title = "Пример";',
    'src/shared/suffix.ts': 'export const suffix = "!";',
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
    for (const name of ['dist','.angular','node_modules']) {
      mkdirSync(join(client,name))
      writeFileSync(join(client,name,'outside.ts'),'unrelated previous output')
    }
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
    assert.equal(graph.input.count,Object.keys(data).length)
    assert.ok(!receipt.includes('outside.ts'))
    assert.equal(graph.entry, 'src/main.ts')
    assert.equal(graph.applicationModules, 3)
    assert.ok(graph.partialLibraries.some(lib =>
      lib.module.startsWith('node_modules/@angular/common/') && lib.declarations > 0))
    assert.ok(graph.globals.some(r => r.key === 'document'))
    assert.ok(graph.externalImports.some(r => r.specifier === '@angular/platform-browser'))
    assert.match(read('aot/src/main.js'), /ɵɵdefineComponent\(/)
    assert.match(read('aot/src/main.js'), /padding:\s*12px/)
    assert.match(run('result').stderr, /new output folder/)
    assert.equal(read('inspection.json'), receipt)
    assert.deepEqual(snapshot(), before)
    writeFileSync(join(client, 'src/value.ts'), data['src/value.ts'] +
      '\nexport type {TreeNode} from "angular-nona-compat/src/tree";')
    assert.match(run('erased').stderr, /src\/value\.ts:2: unexpected native import/)
    writeFileSync(join(client, 'src/value.ts'), data['src/value.ts'])
    writeFileSync(join(client, 'package.json'), JSON.stringify({dependencies: {'angular-nona-compat': '*'}}))
    assert.match(run('leaked').stderr, /external toolchain/)
  } finally {
    for (const label of ['result', 'leaked', 'erased']) {
      rmSync(join(tools, output(label)), {recursive: true, force: true})
    }
    rmSync(dir, {recursive: true, force: true})
  }
})
