import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {basename, join, resolve} from 'node:path'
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

// The real source is an input only in a scratch workspace. Its own project
// and imports are never rewritten. Do not publish a copy or a built bundle.
test('pinned upstream waitForElement in a standalone Angular view', () => {
  const file = 'apps/desktop/src/app/accounts/settings/search/reveal-settings-row.ts'
  const original = readFileSync(join(client,file))
  const blob = createHash('sha1').update('blob ' + original.length + '\0').update(original).digest('hex')
  assert.equal(blob,'97022f59c29b9cdf514f1f771be8fb6c6378f045')
  const dir = mkdtempSync(join(tools,'lookup-test-'))
  const output = elf ? join(tools,'lookup-native') : dir + '-build'
  const packages = Object.fromEntries(['@angular/core','@angular/common','@angular/compiler',
    '@angular/compiler-cli','@angular/platform-browser','typescript'].map(name =>
      ['node_modules/' + name,{version:require(name + '/package.json').version}]))
  const fixture = {
    'angular.json': {projects:{lookup:{projectType:'application',architect:{build:{
      options:{browser:'src/main.ts',tsConfig:'tsconfig.json'},
    }}}}},
    'package.json': {name:'lookup-test',private:true},
    'package-lock.json': {packages},
    'tsconfig.json': {compilerOptions:{target:'ES2016',module:'ES2020',moduleResolution:'bundler',
      lib:['ES2021','DOM'],
      strict:true,types:[],skipLibCheck:true,experimentalDecorators:true},files:['src/main.ts'],
      angularCompilerOptions:{strictTemplates:true}},
    'src/main.ts': [
      'import {Component, inject, signal} from "@angular/core";',
      'import {ViewportScroller} from "@angular/common";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      'import {waitForElement, revealSettingsRow, clearSettingsRowHighlight} from "./reveal-settings-row";',
      '@Component({standalone:true,selector:"app-root",templateUrl:"./page.html",styleUrl:"./page.css"})',
      'class Page {',
      '  field = "строка"; shown = signal(false); state = signal("Ready");',
      '  rowId = "section"; scrolls = signal(0);',
      '  unexpected = signal(false);',
      '  private view = inject(ViewportScroller); offset = -1;',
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
    'src/page.css': '.spacer{height:780px} .tw-bg-bg-brand-softer{background-color:#adebce}',
    'src/page.html': [
      '@if (shown()) { <p class="spacer">Before</p>',
      '  <div [id]="rowId"><input type="hidden">',
      '    <button [disabled]="true" (click)="unexpected.set(true)">Disabled</button>',
      '    <div><input [id]="field" (focus)="focused()" placeholder="Target" /></div></div> }',
      '<button (click)="add()">Add field</button><button (click)="remove()">Remove field</button>',
      '<button (click)="expire()">Check missing</button>',
      "<p>{{ unexpected() ? 'Unexpected click' : state() }}</p>",
      '<p>Scroll {{ scrolls() }}</p>',
      '@if (shown()) { <p class="spacer">After</p> }',
      '@for(row of rows(); track row) { <p id="duplicate" [attr.data-key]="row">{{row}}</p> }',
      '<div [tabIndex]="0" id="panel"><p>Info <span id="inline">details</span></p></div>',
    ].join('\n'),
  }
  try {
    mkdirSync(join(dir,'src'))
    writeFileSync(join(dir,'src/reveal-settings-row.ts'),original)
    for (const [name,data] of Object.entries(fixture)) {
      writeFileSync(join(dir,name),typeof data === 'string' ? data : JSON.stringify(data))
    }
    const build = spawnSync(process.execPath,[cli,dir,basename(output),...elf ? ['--elf'] : []],
      {cwd:tools,encoding:'utf8',timeout:elf ? 1000000 : 75000})
    assert.ifError(build.error)
    assert.equal(build.status,0,build.stderr.slice(-2400))
    const proof = JSON.parse(readFileSync(join(output,'native.json'),'utf8'))
    assert.equal(proof.input.count,Object.keys(fixture).length+1)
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
    const evidence = {file,blob,angular:proof.versions['@angular/core'],js:proof.jsSha256,
      elf:proof.elf,memoryExits:exits,sites:proof.treeSites,scrollSites:proof.scrollSites}
    if (elf) assert.match(proof.elf.sha256,/^[a-f0-9]{64}$/)
    if (elf || keep) {
      writeFileSync(join(output,'lookup-proof.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
      console.log('Target ' + basename(output))
    }
  } finally {
    assert.deepEqual(readFileSync(join(client,file)),original)
    rmSync(dir,{recursive:true,force:true})
    if (!elf && !keep) rmSync(output,{recursive:true,force:true})
  }
})
