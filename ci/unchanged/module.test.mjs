import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {basename, dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'
import {nativeOptions} from '../../workspace/compile.mjs'

const tools = resolve(process.argv[2] ?? 'out/workspace')
const require = createRequire(join(tools, 'package.json'))
const cli = process.argv[3] ? resolve(process.argv[3]) : join(tools, 'node_modules/angular-nona-compat/workspace-cli.mjs')
const memory = fileURLToPath(new URL('./memory.mjs', import.meta.url))

test('default build inputs cannot silently fall back to development settings', () => {
  const build = {defaultConfiguration: 'production', options: {main:'dev.ts', scripts:[]},
    configurations: {production: {main:'prod.ts', scripts:['required.js']}}}
  assert.deepEqual(nativeOptions(build), {main:'prod.ts', scripts:['required.js']})
  build.configurations.production.fileReplacements = [{replace:'a.ts', with:'b.ts'}]
  assert.throws(() => nativeOptions(build), /fileReplacements in production/)
  build.defaultConfiguration = 'unknown'
  assert.throws(() => nativeOptions(build), /missing default configuration/)
  build.defaultConfiguration = 'toString'
  assert.throws(() => nativeOptions(build), /missing default configuration/)
})

test('inspection and native build compile the same default entry and tsConfig', () => {
  const client = mkdtempSync(join(tools, 'default-config-'))
  const output = label => basename(client) + '-' + label
  const production = {browser:'prod.ts', tsConfig:'tsconfig.prod.json', styles:['prod.css']}
  const build = {options:{browser:'dev.ts', tsConfig:'tsconfig.dev.json', styles:['dev.css']},
    defaultConfiguration:'production', configurations:{production}}
  const save = (file, data) => writeFileSync(join(client,file),
    typeof data === 'string' ? data : JSON.stringify(data))
  const report = (folder, file) => JSON.parse(readFileSync(join(tools,output(folder),file),'utf8'))
  const snapshot = () => readdirSync(client,{recursive:true,withFileTypes:true}).map(file =>
    [file.parentPath,file.name,file.isDirectory() ? null : readFileSync(join(file.parentPath,file.name),'utf8')]).sort()
  function compile(command, folder, ...flags) {
    const before = snapshot()
    const result = spawnSync(process.execPath,[command,client,output(folder),...flags],
      {cwd:tools, encoding:'utf8', timeout:60000})
    assert.deepEqual(snapshot(),before)
    assert.equal(result.status,0,result.stderr)
    const inspection = report(folder,'inspection.json')
    assert.equal(inspection.entry,production.browser)
    assert.equal(inspection.config,production.tsConfig)
    assert.equal(inspection.ngcExit,0)
    const aot = join(tools,output(folder),'aot')
    assert.deepEqual(readdirSync(aot),['prod.js'])
    return readFileSync(join(aot,'prod.js'),'utf8')
  }
  try {
    save('angular.json',{projects:{sample:{projectType:'application',targets:{build}}}})
    save('package.json',{name:'sample',private:true})
    save('package-lock.json',{packages:Object.fromEntries(['typescript','@angular/core',
      '@angular/common','@angular/platform-browser','@angular/compiler','@angular/compiler-cli']
      .map(dep=>['node_modules/'+dep,{version:require(dep+'/package.json').version}]))})
    for (const name of ['dev','prod']) {
      save(name+'.css','app-root { color: ' + (name === 'prod' ? '#123456' : '#987654') + '; }')
      save('tsconfig.'+name+'.json',{compilerOptions:{module:'ESNext',target:'ES2022',types:[],
        moduleResolution:'bundler',experimentalDecorators:true,skipLibCheck:true},files:[name+'.ts']})
      save(name+'.ts',[
        'import {Component} from "@angular/core";',
        'import {bootstrapApplication} from "@angular/platform-browser";',
        '@Component({standalone:true,selector:"app-root",template:"'+name+' view"}) class App {}',
        'void bootstrapApplication(App);',
      ].join('\n'))
    }
    const compiler = require.resolve('@angular/compiler-cli/package.json')
    const ngc = join(dirname(compiler),JSON.parse(readFileSync(compiler,'utf8')).bin.ngc)
    const baseline = spawnSync(process.execPath,[ngc,'-p',production.tsConfig,'--outDir','dist'],
      {cwd:client,encoding:'utf8',timeout:60000})
    assert.equal(baseline.status,0,baseline.stderr)
    const expected = readFileSync(join(client,'dist/prod.js'),'utf8')
    assert.match(expected,/prod view/)
    const inspect = join(dirname(cli),'inspect-cli.mjs')
    assert.equal(compile(inspect,'inspected'),expected)
    assert.equal(compile(inspect,'styled','--styles'),expected)
    assert.equal(compile(cli,'native'),expected)
    const native = report('native','native.json')
    assert.equal(native.entry,production.browser)
    const styles = report('styled','styles.json')
    assert.deepEqual(styles.entries.map(entry=>entry.name),production.styles)
    assert.deepEqual(report('native','styles.json'),styles)
    assert.deepEqual(native.styles,styles.entries.map(({name,sha256})=>({name,sha256})))
    assert.equal(readFileSync(join(tools,output('styled'),'styles/0.css'),'utf8'),
      readFileSync(join(client,'prod.css'),'utf8'))
  } finally {
    for (const label of ['inspected','styled','native']) rmSync(join(tools,output(label)),{recursive:true,force:true})
    rmSync(client,{recursive:true,force:true})
  }
})

test('NgModule with browser bootstrap, external template and component stylesheet', () => {
  const client = mkdtempSync(join(tools, 'module-'))
  const output = client + '-build'
  const config = {
    'angular.json': {projects: {sample: {projectType: 'application', architect: {
      build: {options: {main: 'src/main.ts', tsConfig: 'tsconfig.json'}},
    }}}},
    'package.json': {name: 'sample', private: true},
    'package-lock.json': {packages: Object.fromEntries(['typescript', '@angular/core',
      '@angular/compiler', '@angular/compiler-cli'].map(dep => ['node_modules/' + dep,
      {version: require(dep + '/package.json').version}]))},
    'tsconfig.json': {compilerOptions: {module: 'ESNext', target: 'ES2022', strict: true, types: [],
      moduleResolution: 'bundler', experimentalDecorators: true, skipLibCheck: true},
      files: ['src/main.ts'], angularCompilerOptions: {strictTemplates: true}},
    'src/main.ts': [
      'import {Component, NgModule} from "@angular/core";',
      'import {BrowserModule, platformBrowser} from "@angular/platform-browser";',
      '@Component({standalone:false, selector:"app-root", templateUrl:"./page.html", styleUrl:"./page.css"})',
      'class Page { count = 0; increment(){ this.count++ }',
      '  ngOnDestroy(){ (globalThis as any).destroyed = ((globalThis as any).destroyed ?? 0) + 1 } }',
      '@NgModule({declarations:[Page], imports:[BrowserModule], bootstrap:[Page]}) class App {}',
      'void platformBrowser().bootstrapModule(App);',
    ].join('\n'),
    'src/page.html': '<button (click)="increment()">Count {{ count }}<span>hidden</span></button>' +
      '@if (count) {<p [class.accent]="count === 1">Готово<span>hidden</span></p>' +
      '<label [class.zero]="count === 1">Accessible name</label><p class="small">Small</p>}',
    'src/page.css': 'span { display: none; } button + p.accent { color: #2468ab; background: #fffabc; }' +
      'label { font-size: 18px; } label.zero { font-size: 0; height: 65px; } .small { font-size: 0.2px; }',
  }
  function snapshot() {
    return readdirSync(client, {recursive: true, withFileTypes: true}).filter(item => item.isFile())
      .map(item => join(item.parentPath, item.name)).sort().map(file => [file, readFileSync(file, 'utf8')])
  }
  try {
    mkdirSync(join(client, 'src'))
    for (const [path, value] of Object.entries(config)) {
      writeFileSync(join(client, path), typeof value === 'string' ? value : JSON.stringify(value))
    }
    const before = snapshot()
    const result = spawnSync(process.execPath, [cli, client, output.slice(tools.length+1)],
      {cwd: tools, encoding: 'utf8', timeout: 60000})
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(snapshot(), before)
    const run = spawnSync(process.execPath, [memory, 'module'], {cwd: output, encoding: 'utf8', timeout: 15000})
    assert.equal(run.status, 0, run.stderr.slice(-1800))
    console.log(run.stdout)
    assert.deepEqual(snapshot(), before)
  } finally {
    rmSync(output, {recursive: true, force: true})
    rmSync(client, {recursive: true, force: true})
  }
})
