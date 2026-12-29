import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync} from 'node:fs'
import {basename, dirname, join, relative, resolve} from 'node:path'
import {test} from 'node:test'
import {buildProfile} from './lock.mjs'

const tools = resolve(process.argv[2])
const upstream = resolve(process.argv[3])
const cli = join(tools,'node_modules/angular-nona-compat/workspace-cli.mjs')
const elf = process.argv.includes('--elf')
const keep = elf || process.argv.includes('--keep')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const hash = path => sha(readFileSync(path))
const json = path => JSON.parse(readFileSync(path,'utf8'))

function snapshot(dir) {
  return readdirSync(dir,{recursive:true,withFileTypes:true}).map(item => {
    const name = join(item.parentPath,item.name)
    if (item.isSymbolicLink()) return [relative(dir,name),'link:' + readlinkSync(name)]
    assert.ok(item.isDirectory() || item.isFile())
    return [relative(dir,name),item.isDirectory() ? null : hash(name)]
  }).sort()
}

test('unchanged Angular value providers and original platform check through the installed CLI', () => {
  const file = 'libs/platform/src/services/browser-service.ts'
  const original = readFileSync(join(upstream,file))
  const blob = createHash('sha1').update('blob ' + original.length + '\0').update(original).digest('hex')
  assert.equal(blob,'00001cbb1a9049db8648fe2c8d1d96ba146231c6')
  const {manifest,lock} = buildProfile(json(join(upstream,'package-lock.json')),[
    '@angular/core','@angular/common','@angular/compiler','@angular/compiler-cli',
    '@angular/platform-browser','typescript','rxjs','tslib',
  ])
  manifest.name = lock.name = lock.packages[''].name = 'host-values-test'
  manifest.scripts = {build:'ngc -p tsconfig.json'}
  for (const [name,version] of Object.entries(manifest.dependencies)) {
    if (name.startsWith('@angular/')) assert.equal(version,'21.2.20',name)
    assert.equal(json(join(tools,'node_modules',name,'package.json')).version,version,name)
  }
  const fixture = {
    'angular.json':{projects:{'host-values':{projectType:'application',architect:{build:{
      options:{browser:'src/main.ts',tsConfig:'tsconfig.json'},
    }}}}},
    'package.json':manifest,
    'package-lock.json':lock,
    'tsconfig.json':{compilerOptions:{target:'ES2022',module:'ESNext',moduleResolution:'bundler',
      rootDir:'.',outDir:'dist',strict:true,types:[],skipLibCheck:true,experimentalDecorators:true},
      files:['src/main.ts'],angularCompilerOptions:{strictTemplates:true}},
    'src/browser-service.ts':original.toString('utf8'),
    'src/providers.ts':[
      'import {InjectionToken} from "@angular/core";',
      'export const WINDOW = new InjectionToken<Window>("WINDOW");',
      'export const DOCUMENT = new InjectionToken<Document>("DOCUMENT");',
      'export const SYSTEM_LANGUAGE = new InjectionToken<string>("SYSTEM_LANGUAGE");',
      'export const providers = [',
      '  {provide: WINDOW, useValue: window},',
      '  {provide: DOCUMENT, useValue: document},',
      '  {provide: SYSTEM_LANGUAGE, useFactory: (window: Window) => window.navigator.language, deps: [WINDOW]},',
      '];',
    ].join('\n'),
    'src/main.ts':[
      'import {Component, ElementRef, inject, provideAppInitializer, signal} from "@angular/core";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      'import {DOCUMENT, SYSTEM_LANGUAGE, WINDOW, providers} from "./providers";',
      'import {isBrowserSafariApi} from "./browser-service";',
      'let destroyed = 0;',
      'let resizes = 0;',
      'function resized() { resizes++; }',
      'window.addEventListener("resize", resized);',
      'const providedWindow = providers.find(p => p.provide === WINDOW)!.useValue as Window;',
      'providedWindow.addEventListener("resize", resized);',
      '@Component({standalone:true, selector:"app-root", templateUrl:"./page.html", styleUrl:"./page.css"})',
      'class Page {',
      '  private host = inject(ElementRef<HTMLElement>).nativeElement;',
      '  private doc = inject(DOCUMENT);',
      '  private view = inject(WINDOW);',
      '  private language = inject(SYSTEM_LANGUAGE);',
      '  status = signal(this.describe("Ready"));',
      '  constructor() {',
      '    document.body.classList.add("ready");',
      '    if (!this.doc.body.classList.contains("ready")) throw Error("Missing body class");',
      '    this.view.addEventListener("resize", resized);',
      '    this.view.addEventListener("resize", () => this.view.removeEventListener("resize", resized), {once:true});',
      '  }',
      '  resizeCalls() { return resizes; }',
      '  private describe(action: string) {',
      '    if (this.host.ownerDocument !== this.doc || this.doc.defaultView !== this.view ||',
      '        this.view.document !== this.doc) throw Error("Inconsistent host identity");',
      '    if (!this.view.navigator.userAgent || this.view.navigator.userAgent !== navigator.userAgent ||',
      '        !this.language || this.language !== navigator.language) throw Error("Inconsistent platform values");',
      '    return action + " " + this.language + (isBrowserSafariApi() ? " Safari" : " desktop");',
      '  }',
      '  check() {',
      '    this.doc.body.classList.remove("ready");',
      '    if (document.body.classList.contains("ready")) throw Error("Stale body class");',
      '    this.status.set(this.describe("Clicked"));',
      '  }',
      '  ngOnDestroy() { console.log("PASS host values destroy " + (++destroyed)); }',
      '}',
      'void bootstrapApplication(Page, {providers: [',
      '  ...providers, provideAppInitializer(() => { inject(SYSTEM_LANGUAGE); }),',
      ']}).catch(error => console.error("Startup failed", error, providedWindow.document));',
    ].join('\n'),
    'src/page.html':'<p>{{ status() }}</p>\n<button (click)="check()">Check providers</button>',
    'src/page.css':'p { color: #123456; }',
  }
  assert.doesNotMatch(JSON.stringify(fixture),/angular-nona-compat|nona:|native-platform:|<n-/)
  const output = join(tools,'host-values-native')
  assert.ok(!existsSync(output),'Expected a fresh output directory at ' + output)
  const dir = mkdtempSync(tools + '-host-values-test-')
  try {
    mkdirSync(join(dir,'src'))
    for (const [name,data] of Object.entries(fixture)) {
      writeFileSync(join(dir,name),typeof data === 'string' ? data : JSON.stringify(data),{flag:'wx'})
    }
    function npm(...args) {
      const options = {cwd:dir,stdio:'inherit'}
      const executable = process.env.npm_execpath ?? join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js')
      if (existsSync(executable)) execFileSync(process.execPath,[executable,...args],options)
      else execFileSync('npm',args,options)
    }
    npm('ci','--offline','--ignore-scripts','--no-audit','--no-fund')
    assert.ok(!existsSync(join(dir,'node_modules/angular-nona-compat')))
    npm('run','build','--offline','--ignore-scripts')
    assert.deepEqual(readFileSync(join(dir,'src/browser-service.ts')),original)
    const before = snapshot(dir)
    const modules = ['src/main.js','src/providers.js','src/browser-service.js']
    const aot = Object.fromEntries(modules.map(name=>[name,hash(join(dir,'dist',name))]))
    const build = spawnSync(process.execPath,[cli,dir,basename(output),...elf ? ['--elf'] : []],
      {cwd:tools,encoding:'utf8',timeout:elf ? 1000000 : 75000})
    assert.deepEqual(snapshot(dir),before)
    assert.ifError(build.error)
    assert.equal(build.status,0,build.stderr.slice(-2400))
    const inspection = json(join(output,'inspection.json'))
    const proof = json(join(output,'native.json'))
    assert.equal(inspection.ngcExit,0)
    assert.equal(inspection.nativeLink,'linked')
    assert.ok(!existsSync(join(output,'requirements.json')))
    assert.equal(proof.entry,'src/main.ts')
    assert.deepEqual(proof.input,inspection.input)
    assert.equal(proof.input.count,Object.keys(fixture).length)
    assert.equal(proof.versions['@angular/core'],'21.2.20')
    for (const name of modules) {
      assert.ok(proof.application.includes(name),name)
      assert.equal(hash(join(output,'aot',name)),aot[name],name)
    }
    const sites = (list,adapter) => {
      assert.deepEqual(list,inspection.globals.filter(s=>s.adapter===adapter))
      return list.map(s=>[s.module,s.key]).sort()
    }
    assert.deepEqual(sites(proof.hostValueSites,'hostValue'),[
      ['src/providers.js','document'],['src/providers.js','window'],
    ])
    assert.deepEqual(sites(proof.navigatorSites,'navigator'),[
      ...Array.from({length:3},()=>['src/browser-service.js','navigator.userAgent.indexOf']),
      ['src/main.js','navigator.language'],['src/main.js','navigator.userAgent'],
    ])
    assert.ok(!proof.dependencies.some(d=>/node_modules\/(?:electron|zone\.js|@angular\/platform-browser)/.test(d)))
    assert.equal(hash(join(output,'application.js')),proof.jsSha256)
    if (elf) assert.equal(hash(join(output,'application')),proof.elf.sha256)
    else assert.equal(proof.elf,null)
    if (keep) {
      const evidence = {file,blob,helperSha256:sha(original),versions:proof.versions,input:proof.input,
        unchangedEntries:before.length,inputLock:hash(join(dir,'package-lock.json')),aot,
        buildExit:build.status,hostValueSites:proof.hostValueSites,navigatorSites:proof.navigatorSites,
        js:proof.jsSha256,elf:proof.elf}
      writeFileSync(join(output,'host-values-proof.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
      console.log('Target ' + basename(output))
    }
  } finally {
    rmSync(dir,{recursive:true,force:true})
    if (!keep) rmSync(output,{recursive:true,force:true})
    assert.equal(hash(join(upstream,file)),sha(original))
  }
})
