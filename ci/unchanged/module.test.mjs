import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join, resolve} from 'node:path'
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
})

test('cannot override an Angular entry or silently replace pinned browser packages', () => {
  const dir = mkdtempSync(join(tools, 'mismatch-'))
  const client = join(dir, 'app')
  try {
    mkdirSync(client)
    const save = (name, value) => writeFileSync(join(client, name), JSON.stringify(value))
    save('package.json', {name:'sample', private:true})
    save('angular.json', {projects:{sample:{projectType:'application', architect:{
      build:{options:{main:'src/main.ts', tsConfig:'tsconfig.json'}},
    }}}})
    const packages = Object.fromEntries(['typescript', '@angular/core', '@angular/compiler',
      '@angular/compiler-cli'].map(name => ['node_modules/' + name, {version:require(name + '/package.json').version}]))
    function rejected(folder, pattern, ...args) {
      const result = spawnSync(process.execPath, [cli, client, folder, ...args],
        {cwd:dir, encoding:'utf8', timeout:15000})
      assert.equal(result.status, 1)
      assert.match(result.stderr, pattern)
    }
    rejected('entry', /--entry is only for projects without angular.json/, '--entry', 'other.ts')
    for (const dep of ['common', 'platform-browser']) {
      save('package-lock.json', {packages:{...packages, ['node_modules/@angular/' + dep]:{version:'0.0.0'}}})
      rejected(dep, new RegExp('@angular/' + dep + ': expected 0.0.0, installed '))
    }
  } finally {
    rmSync(dir, {recursive:true, force:true})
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
      'import {Component, NgModule, InjectionToken, ElementRef, inject} from "@angular/core";',
      'import {BrowserModule, platformBrowser} from "@angular/platform-browser";',
      'const screenToken = new InjectionToken<Window>("screen");',
      'const treeToken = new InjectionToken<Document>("tree");',
      'const providers = [{provide: screenToken, useValue: window}, {provide: treeToken, useValue: document}];',
      '@Component({standalone:false, selector:"app-root", templateUrl:"./page.html", styleUrl:"./page.css"})',
      'class Page { count = 0; increment(){ this.count++ }',
      '  constructor(){',
      '    const doc = inject(treeToken), view = inject(screenToken);',
      '    if (doc !== inject(ElementRef).nativeElement.ownerDocument || doc.defaultView !== view ||',
      '        view.document !== doc || view.navigator.userAgent !== navigator.userAgent) throw Error("Host mismatch");',
      '  }',
      '  ngOnDestroy(){ (globalThis as any).destroyed = ((globalThis as any).destroyed ?? 0) + 1 } }',
      '@NgModule({declarations:[Page], imports:[BrowserModule], providers, bootstrap:[Page]}) class App {}',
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
