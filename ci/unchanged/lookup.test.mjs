import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {basename, join, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'

const tools = resolve(process.argv[2] ?? 'out/desktop-tools')
const client = resolve(process.argv[3] ?? join(tools,'client'))
const cli = process.argv[4] && !process.argv[4].startsWith('--') ? resolve(process.argv[4]) :
  join(tools,'node_modules/angular-nona-compat/workspace-cli.mjs')
const require = createRequire(join(tools,'package.json'))
const elf = process.argv.includes('--elf')
const keep = process.argv.includes('--keep')
const memory = fileURLToPath(new URL('./memory.mjs',import.meta.url))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const gitBlob = bytes => createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex')

function snapshot(dir) {
  return readdirSync(dir,{recursive:true,withFileTypes:true}).map(item => {
    const name = join(item.parentPath,item.name)
    if (item.isSymbolicLink()) return [relative(dir,name),'link:' + readlinkSync(name)]
    assert.ok(item.isDirectory() || item.isFile())
    return [relative(dir,name),item.isDirectory() ? null : sha(readFileSync(name))]
  }).sort()
}

// The real source is an input only in a scratch workspace. Its own project
// and imports are never rewritten. Do not publish a copy or a built bundle.
test('pinned upstream waitForElement and CustomBlockScrollStrategy in a standalone Angular view', () => {
  const file = 'apps/desktop/src/app/accounts/settings/search/reveal-settings-row.ts'
  const original = readFileSync(join(client,file))
  const blob = gitBlob(original)
  assert.equal(blob,'97022f59c29b9cdf514f1f771be8fb6c6378f045')
  const dialog = 'libs/components/src/dialog/dialog.service.ts'
  const dialogSource = readFileSync(join(client,dialog))
  const dialogBlob = gitBlob(dialogSource)
  assert.equal(dialogBlob,'8f014ce0fc70df4737a4bf3157b4d5ee67e8847a')
  const dialogOutput = join(tools,'build/aot',dialog.slice(0,-3) + '.js')
  function compiledDialog() {
    if (elf) return readFileSync(dialogOutput,'utf8')
    const ts = require('typescript')
    const result = ts.transpileModule(dialogSource.toString('utf8'),{fileName:dialog,reportDiagnostics:true,
      compilerOptions:{target:ts.ScriptTarget.ES2016,module:ts.ModuleKind.ES2020,experimentalDecorators:true}})
    assert.deepEqual(result.diagnostics,[])
    return result.outputText
  }
  // Keep the emitted declaration byte-for-byte. The rest of the dialog service
  // and its dependencies are outside this focused test.
  const source = compiledDialog()
  const ast = require('@babel/core').parseSync(source,{configFile:false,babelrc:false,sourceType:'module'})
  const declarations = ast.program.body.filter(s =>
    s.type === 'ClassDeclaration' && s.id?.name === 'CustomBlockScrollStrategy')
  assert.equal(declarations.length,1)
  const strategy = source.slice(declarations[0].start,declarations[0].end)
  assert.match(strategy,/document\.body\.classList\.add\("tw-overflow-hidden"\)/)
  assert.match(strategy,/document\.body\.classList\.remove\("tw-overflow-hidden"\)/)
  const packages = Object.fromEntries(['@angular/core','@angular/common','@angular/compiler',
    '@angular/compiler-cli','@angular/platform-browser','typescript'].map(name =>
      ['node_modules/' + name,{version:require(name + '/package.json').version}]))
  const fixture = {
    'angular.json': {projects:{lookup:{projectType:'application',architect:{build:{
      options:{browser:'src/main.ts',tsConfig:'tsconfig.json',styles:['src/scroll.css']},
    }}}}},
    'package.json': {name:'lookup-test',private:true},
    'package-lock.json': {packages},
    'tsconfig.json': {compilerOptions:{target:'ES2016',module:'ES2020',moduleResolution:'bundler',
      lib:['ES2021','DOM'],
      strict:true,types:[],allowJs:true,skipLibCheck:true,experimentalDecorators:true},files:['src/main.ts','src/scroll.js'],
      angularCompilerOptions:{strictTemplates:true}},
    'src/scroll.js': strategy + '\nexport {CustomBlockScrollStrategy};\n',
    'src/main.ts': [
      'import {Component, inject, signal} from "@angular/core";',
      'import {ViewportScroller} from "@angular/common";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      'import {waitForElement, revealSettingsRow, clearSettingsRowHighlight} from "./reveal-settings-row";',
      'import {CustomBlockScrollStrategy} from "./scroll.js";',
      '@Component({standalone:true,selector:"app-root",templateUrl:"./page.html",styleUrl:"./page.css"})',
      'class Page {',
      '  field = "строка"; shown = signal(false); state = signal("Ready");',
      '  rowId = "section"; scrolls = signal(0);',
      '  unexpected = signal(false);',
      '  private view = inject(ViewportScroller); offset = -1;',
      '  private strategy = new CustomBlockScrollStrategy();',
      '  lock(){ this.strategy.enable(); }',
      '  unlock(){ this.strategy.disable(); }',
      '  locked(){ return document.body.classList.contains("tw-overflow-hidden"); }',
      '  constructor(){ window.onscroll = () => {',
      '    this.offset = this.view.getScrollPosition()[1]; this.scrolls.update(n=>n+1);',
      '  }; }',
      '  clear(){ clearSettingsRowHighlight(); }',
      '  revealPlain(){ const plain = document.getElementById("duplicate"); if (plain) revealSettingsRow(plain); }',
      '  nearest(){ document.getElementById(this.rowId)?.scrollIntoView?.({block:"nearest"}); }',
      '  rows = signal([1,2]); notifications = 0;',
      '  async add(){',
      '    if (document.getElementById(this.field)) throw Error("Stale result");',
      '    const pending = waitForElement(this.rowId, 5000);',
      '    this.shown.set(true);',
      '    const found = await pending;',
      '    if (!found || found !== await waitForElement(this.rowId,0)) throw Error("Wrong row");',
      '    revealSettingsRow(found,true);',
      '  }',
      '  focused(){',
      '    if (document.activeElement !== document.getElementById(this.field)) throw Error("Wrong focus");',
      '    this.state.set("Focused");',
      '  }',
      '  remove(){ this.clear(); this.shown.set(false); this.state.set("Removed"); }',
      '  async expire(){',
      '    if (await waitForElement(this.rowId,0) !== null) throw Error("Stale tree");',
      '    this.state.set("Missing");',
      '  }',
      '  first(){ const row = document.getElementById("duplicate"); return row?.getAttribute("data-key"); }',
      '  find(id:string){ return document.getElementById(id); }',
      '  monitor(){',
      '    const watch = new MutationObserver(() => this.notifications++);',
      '    watch.observe(document.body,{childList:true,subtree:true});',
      '    return () => watch.disconnect();',
      '  }',
      '  ngOnDestroy(){ this.clear(); window.onscroll = null;',
      '    (globalThis as any).destroyed = ((globalThis as any).destroyed ?? 0) + 1; }',
      '}',
      'void bootstrapApplication(Page);',
    ].join('\n'),
    'src/page.css': 'p{height:24px} .spacer{height:780px} .tw-bg-bg-brand-softer{background-color:#adebce}',
    'src/scroll.css': [
      'body.tw-overflow-hidden { overflow: var(--modal-overflow, auto); }',
      'body.tw-overflow-hidden:has(.locked) { --modal-overflow: hidden HIDDEN; }',
      'body.tw-overflow-hidden .unlocked { display: none; }',
      'body:not(.tw-overflow-hidden) .locked { display: none; }',
    ].join('\n'),
    'src/page.html': [
      '@if (shown()) { <p class="spacer">Before</p>',
      '  <div [id]="rowId"><input type="hidden">',
      '    <button [disabled]="true" (click)="unexpected.set(true)">Disabled</button>',
      '    <div><input [id]="field" (focus)="focused()" placeholder="Target" /></div></div> }',
      '<button (click)="add()">Add field</button><button (click)="remove()">Remove field</button>',
      '<button (click)="locked() ? unlock() : lock()">Toggle lock</button>',
      "<p>{{ unexpected() ? 'Unexpected click' : state() }}</p>",
      '<p>Scroll {{ scrolls() }}</p>',
      '<p class="locked">Locked</p><p class="unlocked">Unlocked</p>',
      '<button (click)="expire()">Check missing</button>',
      '@if (shown()) { <p class="spacer">After</p> }',
      '@for(row of rows(); track row) { <p id="duplicate" [attr.data-key]="row">{{row}}</p> }',
      '<div [tabIndex]="0" id="panel"><p>Info <span id="inline">details</span></p></div>',
    ].join('\n'),
  }
  assert.doesNotMatch(JSON.stringify(fixture),/angular-nona-compat|nona:|native-platform:|<n-/)
  const dir = mkdtempSync(join(tools,'lookup-test-'))
  const output = elf ? join(tools,'lookup-native') : dir + '-build'
  try {
    mkdirSync(join(dir,'src'))
    writeFileSync(join(dir,'src/reveal-settings-row.ts'),original)
    for (const [name,data] of Object.entries(fixture)) {
      writeFileSync(join(dir,name),typeof data === 'string' ? data : JSON.stringify(data))
    }
    const before = snapshot(dir)
    const build = spawnSync(process.execPath,[cli,dir,basename(output),...elf ? ['--elf'] : []],
      {cwd:tools,encoding:'utf8',timeout:elf ? 1000000 : 75000})
    assert.deepEqual(snapshot(dir),before)
    assert.ifError(build.error)
    assert.equal(build.status,0,build.stderr.slice(-2400))
    const proof = JSON.parse(readFileSync(join(output,'native.json'),'utf8'))
    const inspection = JSON.parse(readFileSync(join(output,'inspection.json'),'utf8'))
    assert.equal(inspection.ngcExit,0)
    assert.deepEqual(proof.input,inspection.input)
    assert.equal(proof.input.count,Object.keys(fixture).length+1)
    assert.ok(proof.styles.some(sheet=>sheet.name==='src/scroll.css'))
    assert.ok(proof.application.includes('src/scroll.js'))
    assert.deepEqual(proof.styleSites,inspection.globals.filter(s=>s.adapter==='pageClass'))
    assert.deepEqual(proof.styleSites.map(s=>[s.module,s.key]).sort(),[
      ['src/main.js','document.body.classList.contains'],
      ['src/scroll.js','document.body.classList.add'],
      ['src/scroll.js','document.body.classList.remove'],
    ])
    assert.ok(proof.styleSites.every(s=>s.line>0 && s.column>0))
    assert.deepEqual(proof.treeSites.filter(s=>s.module==='src/reveal-settings-row.js').map(s=>s.key),
      ['document.getElementById','MutationObserver','document.getElementById','document.body'])
    assert.ok(proof.application.includes('src/reveal-settings-row.js'))
    assert.ok(proof.scrollSites.some(s=>s.module==='src/reveal-settings-row.js' && s.block==='center'))
    assert.ok(proof.scrollSites.some(s=>s.module==='src/main.js' && s.block==='nearest'))
    assert.equal(proof.window.scroll.minWidth,0)
    assert.ok(proof.dependencies.every(d=>!d.includes('node_modules/@angular/platform-browser/')))
    const emitted = readFileSync(join(output,'aot/src/reveal-settings-row.js'),'utf8')
    assert.match(emitted,/new MutationObserver/)
    assert.match(emitted,/\.call\(row,\s*\{\s*block:\s*"center"/)
    assert.match(emitted,/export function waitForElement/)
    const exits = []
    for (const mode of ['--close','--destroy']) {
      const run = spawnSync(process.execPath,[memory,'lookup',mode],{cwd:output,encoding:'utf8',timeout:15000})
      assert.ifError(run.error)
      assert.equal(run.status,0,run.stderr.slice(-1800))
      console.log(mode,run.stdout)
      exits.push(run.status)
    }
    assert.deepEqual(snapshot(dir),before)
    const evidence = {file,blob,dialog,dialogBlob,strategySha256:sha(strategy),
      strategyOrigin:elf ? 'Desktop AOT' : 'ts.transpileModule',dialogJsSha256:sha(source),
      scrollAotSha256:sha(readFileSync(join(output,'aot/src/scroll.js'))),
      input:proof.input,unchangedEntries:before.length,angular:proof.versions['@angular/core'],js:proof.jsSha256,
      elf:proof.elf,memoryExits:exits,sites:proof.treeSites,scrollSites:proof.scrollSites,styleSites:proof.styleSites}
    if (elf) assert.match(proof.elf.sha256,/^[a-f0-9]{64}$/)
    if (elf || keep) {
      writeFileSync(join(output,'lookup-proof.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
      console.log('Target ' + basename(output))
    }
  } finally {
    assert.deepEqual(readFileSync(join(client,file)),original)
    assert.deepEqual(readFileSync(join(client,dialog)),dialogSource)
    if (elf) assert.equal(sha(readFileSync(dialogOutput)),sha(source))
    rmSync(dir,{recursive:true,force:true})
    if (!elf && !keep) rmSync(output,{recursive:true,force:true})
  }
})
