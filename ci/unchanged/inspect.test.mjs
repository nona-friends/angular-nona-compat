import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {basename, dirname, join, resolve} from 'node:path'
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

// The original and staging roots have different parents. Identically named
// configs above them must never be silently exchanged by the compiler.
function withProject(check) {
  const parent = mkdtempSync(join(tools,'inputs-'))
  const client = join(parent,'project','app')
  const name = basename(parent)
  const files = {
    'angular.json': {projects: {demo: {projectType:'application', targets:{
      build:{options:{browser:'main.ts',tsConfig:'tsconfig.json'}}}}}},
    'tsconfig.json': {files:['main.ts'],extends:'./base'},
    'base.json': {compilerOptions:{module:'ESNext',target:'ES2022',types:[],experimentalDecorators:true,
      moduleResolution:'bundler',skipLibCheck:true}},
    'package.json': {name:'demo',private:true},
    'package-lock.json': {packages:Object.fromEntries(['@angular/core','@angular/common','@angular/compiler',
      '@angular/compiler-cli','@angular/platform-browser','typescript','rxjs','tslib'].map(dep =>
      ['node_modules/'+dep,{version:require(dep+'/package.json').version}]))},
    'main.ts': [
      'import {Component} from "@angular/core";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      '@Component({standalone:true,selector:"app-root",template:"Hello"}) class App {}',
      'void bootstrapApplication(App);',
    ].join('\n'),
  }
  const snapshot = () => readdirSync(client,{recursive:true,withFileTypes:true})
    .map(item=>[item.name,item.isDirectory()?null:readFileSync(join(item.parentPath,item.name))])
  const outputs = []
  function run(native = false) {
    const destination = name + '-' + outputs.length
    const output = join(tools,destination)
    outputs.push(output)
    for (const [file,value] of Object.entries(files)) writeFileSync(join(client,file),
      typeof value === 'string' ? value : JSON.stringify(value))
    const before = snapshot()
    const command = native ? join(dirname(cli),'workspace-cli.mjs') : cli
    const result = spawnSync(process.execPath,[command,client,destination],{cwd:tools,encoding:'utf8',timeout:60000})
    assert.deepEqual(snapshot(),before)
    assert.ifError(result.error)
    assert.ok(!existsSync(join(output,'source')))
    return {...result,output}
  }
  try {
    mkdirSync(client,{recursive:true})
    check({files,run,parent,name})
  } finally {
    for (const out of outputs) rmSync(out,{recursive:true,force:true})
    rmSync(parent,{recursive:true,force:true})
  }
}

test('config inheritance stays inside the workspace for both commands', () => withProject(({files,run,parent,name})=>{
  const outside = '../../'+name+'/shared'
  mkdirSync(join(parent,name))
  for (const [path,strict] of [[parent,false],[join(parent,name),true]]) {
    writeFileSync(join(path,'shared.json'),JSON.stringify({compilerOptions:{strict}}))
  }
  files['base.json'].extends = outside
  for (const native of [false,true]) {
    const result = run(native)
    assert.notEqual(result.status,0,'Unexpected acceptance of an external base config')
    assert.match(result.stderr,/base\.json.*extends outside workspace/)
    assert.ok(!existsSync(join(result.output,'aot')))
  }
  files['base.json'].extends = ['./other',outside]
  files['other.json'] = '{ /* project defaults */ "compilerOptions": { "strict": true, } }'
  assert.match(run().stderr,/extends outside workspace/)
  for (const ref of ['@some/config', join(parent,'shared.json')]) {
    files['base.json'].extends = ref
    assert.match(run().stderr,/extends requires a relative configuration path/)
  }
  files['base.json'].extends = ['./other']
  const valid = run()
  assert.equal(valid.status,0,valid.stderr)
}))

test('runtime dependency versions follow the application lock', () => withProject(({files,run})=>{
  files['package-lock.json'].packages['node_modules/rxjs'].version = '0.0.1'
  const result = run()
  assert.notEqual(result.status,0,'Unexpected acceptance of a different RxJS')
  assert.match(result.stderr,/rxjs: expected 0\.0\.1, installed/)
}))

test('a missing nested runtime dependency cannot fall back to a different root version', () =>
  withProject(({files,run})=>{
    const dir = mkdtempSync(join(tools,'node_modules','uses-rxjs-'))
    try {
      const name = basename(dir)
      const key = 'node_modules/'+name
      writeFileSync(join(dir,'package.json'),JSON.stringify({name,version:'1.0.0',main:'index.js'}))
      writeFileSync(join(dir,'index.js'),'import {of} from "rxjs"; export const values = of(1);')
      files['main.ts'] = 'import "'+name+'";\n' + files['main.ts']
      const packages = files['package-lock.json'].packages
      packages[key] = {version:'1.0.0',dependencies:{rxjs:'0.0.1'}}
      packages[key+'/node_modules/rxjs'] = {version:'0.0.1'}
      const result = run()
      assert.notEqual(result.status,0,'Unexpected use of the root RxJS')
      assert.match(result.stderr,/uses-rxjs-[\w-]+\/node_modules\/rxjs.*resolved node_modules\/rxjs/)
    } finally { rmSync(dir,{recursive:true,force:true}) }
  }))

test('CSS package versions follow the application lock', () => withProject(({files,run})=>{
  const module = mkdtempSync(join(tools,'node_modules','theme-'))
  try {
    writeFileSync(join(module,'package.json'),JSON.stringify({name:basename(module),version:'1.0.0'}))
    writeFileSync(join(module,'theme.css'),'app-root { color: #123456; }')
    const key = 'node_modules/'+basename(module)
    files['angular.json'].projects.demo.targets.build.options.styles = [key+'/theme.css']
    files['package-lock.json'].packages[key] = {version:'2.0.0'}
    const result = run(true)
    assert.notEqual(result.status,0,'Unexpected acceptance of a different stylesheet package')
    assert.match(result.stderr,/theme-[a-zA-Z0-9]+: expected 2\.0\.0, installed 1\.0\.0/)
    assert.ok(!existsSync(join(result.output,'application.js')))
  } finally { rmSync(module,{recursive:true,force:true}) }
}))

test('ordinary standalone application, preserved inputs and output, no application execution', () => {
  const dir = mkdtempSync(join(tools, 'inspect-test-'))
  const client = join(dir, 'client')
  const data = {
    'angular.json': {projects: {sample: {projectType: 'application', targets: {
      build: {options: {browser: 'src/main.ts', tsConfig: 'tsconfig.app.json'}},
    }}}},
    'package.json': {name: 'sample', private: true},
    'package-lock.json': {packages: Object.fromEntries(['typescript', '@angular/core',
      '@angular/common', '@angular/platform-browser', 'rxjs', 'tslib',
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
