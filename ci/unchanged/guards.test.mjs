import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {basename, join, relative, resolve} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {buildProfile} from './lock.mjs'

const tools = resolve(process.argv[2])
const upstream = resolve(process.argv[3])
const cli = join(tools,'node_modules/angular-nona-compat/workspace-cli.mjs')
const elf = process.argv.includes('--elf')
const keep = elf || process.argv.includes('--keep')
const memory = fileURLToPath(new URL('./memory.mjs',import.meta.url))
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

// Run the upstream ranking function against synthetic entries in a separate
// Angular project. Neither the input helper nor its compiled bundle is published.
test('Angular page classes, event targets, settings search and focus after removing a row', () => {
  const file = 'apps/desktop/src/app/accounts/settings/search/search-settings.ts'
  const original = readFileSync(join(upstream,file))
  const blob = createHash('sha1').update('blob ' + original.length + '\0').update(original).digest('hex')
  assert.equal(blob,'84f6e3447966ae6688c8780655a71406a2088a00')
  const {manifest,lock} = buildProfile(json(join(upstream,'package-lock.json')),[
    '@angular/core','@angular/common','@angular/compiler','@angular/compiler-cli',
    '@angular/platform-browser','typescript','rxjs','tslib',
  ])
  manifest.name = lock.name = lock.packages[''].name = 'guards-test'
  manifest.scripts = {build:'ngc -p tsconfig.json'}
  for (const [name,version] of Object.entries(manifest.dependencies)) {
    if (name.startsWith('@angular/')) assert.equal(version,'21.2.20',name)
    assert.equal(json(join(tools,'node_modules',name,'package.json')).version,version,name)
  }
  const layout = 'libs/components/src/layout/layout.component.ts'
  const layoutSource = readFileSync(join(upstream,layout))
  const layoutBlob = createHash('sha1').update('blob ' + layoutSource.length + '\0').update(layoutSource).digest('hex')
  assert.equal(layoutBlob,'580dd563869da549194a90caea7c80e281022247')
  const local = createRequire(join(tools,'package.json'))
  const emitted = name => join(tools,'build/aot',name.slice(0,-3) + '.js')
  function compiled(name,source) {
    if (elf) return readFileSync(emitted(name))
    const ts = local('typescript')
    const result = ts.transpileModule(source.toString('utf8'),{fileName:name,reportDiagnostics:true,
      compilerOptions:{target:ts.ScriptTarget.ES2016,module:ts.ModuleKind.ES2020}})
    assert.deepEqual(result.diagnostics,[])
    return Buffer.from(result.outputText)
  }
  const helper = compiled(file,original)
  // Exercise the standalone predicate from the original emitted module.
  // Do not import the layout component or any of its services into this test.
  const source = compiled(layout,layoutSource).toString('utf8')
  const ast = local('@babel/core').parseSync(source,{configFile:false,babelrc:false,sourceType:'module'})
  const declarations = ast.program.body.filter(s => s.type === 'VariableDeclaration' && s.kind === 'const' &&
    s.declarations.length === 1 && s.declarations[0].id.name === 'isNothingFocused')
  assert.equal(declarations.length,1)
  const predicate = source.slice(declarations[0].start,declarations[0].end)
  assert.match(predicate,/document\.documentElement/)
  assert.match(predicate,/document\.activeElement/)
  const fixture = {
    'angular.json':{projects:{sample:{projectType:'application',architect:{build:{
      options:{browser:'src/main.ts',tsConfig:'tsconfig.json',styles:['src/styles.css']},
    }}}}},
    'package.json':manifest,
    'package-lock.json':lock,
    'tsconfig.json':{compilerOptions:{target:'ES2022',module:'ESNext',moduleResolution:'bundler',
      rootDir:'.',outDir:'dist',strict:true,types:[],allowJs:true,skipLibCheck:true,experimentalDecorators:true},
      files:['src/main.ts','src/search-settings.js','src/focus.js'],angularCompilerOptions:{strictTemplates:true}},
    'src/focus.js':predicate + '\nexport {isNothingFocused};\n',
    'src/main.ts':[
      'import {afterNextRender, Component, computed, HostListener, inject, Injector, signal} from "@angular/core";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      'import {searchSettings} from "./search-settings.js";',
      'import {isNothingFocused} from "./focus.js";',
      'document.body.classList.add("day");',
      'if (!document.body.classList.contains("day")) throw Error("Missing initial theme");',
      'const entries = [{labelKey:"Tools",keywords:["generate"]}, {labelKey:"Key generator"},',
      '  {labelKey:"Generator"}, {labelKey:"Account"}];',
      'function shadowed(target: unknown) {',
      '  class HTMLInputElement {}',
      '  let calls = 0;',
      '  const type = () => { calls++; return HTMLInputElement; };',
      '  return !(target instanceof HTMLInputElement) && new HTMLInputElement() instanceof type() && calls === 1;',
      '}',
      '@Component({standalone:true,selector:"app-root",host:{class:"shell"},templateUrl:"./page.html",styleUrl:"./page.css"})',
      'class Page {',
      '  cleaned = false;',
      '  day() { document.body.classList.add("day"); }',
      '  contrast(on:boolean) { return document.documentElement.classList.toggle("contrast",on); }',
      '  loading(root:boolean,on:boolean) {',
      '    if (root) document.documentElement.classList.toggle("loading",on);',
      '    else document.body.classList.toggle("loading",on);',
      '  }',
      '  invalid() { document.body.classList.add("night","two words"); }',
      '  hasNight() { return document.body.classList.contains("night"); }',
      '  reset() { document.body.classList.remove("day"); }',
      '  night() { return document.body.classList.toggle("night"); }',
      '  hasDay() { return document.body.classList.contains("day"); }',
      '  hasShell() { return document.body.classList.contains("shell"); }',
      '  injector = inject(Injector);',
      '  show = signal(true); restored = signal(false);',
      '  active = signal(document.hasFocus());',
      '  transitions = 0; waiting = false;',
      '  nothing = isNothingFocused;',
      '  hidden = signal(false);',
      '  hideGroup() {',
      '    this.hidden.set(true);',
      '    return new Promise<boolean>(resolve => afterNextRender(() => {',
      '      resolve(!!this.input?.isConnected && isNothingFocused() && document.activeElement === document.body);',
      '    }, {injector:this.injector}));',
      '  }',
      '  current() { return document.hasFocus(); }',
      '  enter = () => this.activity(true);',
      '  constructor(){ window.addEventListener("focus",this.enter); }',
      '  @HostListener("window:blur") leave(){ this.activity(false); }',
      '  activity(value: boolean) {',
      '    if (document.hasFocus() !== value || this.active() === value) throw Error("Invalid window transition");',
      '    this.active.set(value); this.transitions++;',
      '    console.log(value ? "PASS window active" : "PASS window inactive");',
      '  }',
      '  remove(row: HTMLButtonElement, field: HTMLInputElement) {',
      '    if (document.activeElement !== row || isNothingFocused()) throw Error("Expected focused row");',
      '    this.show.set(false);',
      '    afterNextRender(() => {',
      '      if (row.isConnected || !isNothingFocused() || document.activeElement !== document.body)',
      '        throw Error("Expected empty focus after removal");',
      '      this.waiting = true; field.focus({preventScroll:true});',
      '    }, {injector:this.injector});',
      '  }',
      '  redirect = signal(false);',
      '  focused(field: HTMLInputElement) {',
      '    if (this.redirect()) document.querySelector<HTMLInputElement>("#alternate")?.focus();',
      '    if (!this.waiting) return;',
      '    if (isNothingFocused() || document.activeElement !== field) throw Error("Focus was not restored");',
      '    this.waiting = false; this.restored.set(true);',
      '  }',
      '  neighbor = signal(0); leading = signal(false);',
      '  selectSearch() { document.querySelector<HTMLInputElement>("section #search")?.select(); }',
      '  @HostListener("window:keydown", ["$event"]) key(e: KeyboardEvent) {',
      '    if (e.key === "F6") { const el = this.input; el?.focus(); el?.select(); }',
      '    if (e.key === "F7") this.neighbor.update(n=>n+1);',
      '    if (e.key === "F8") this.leading.set(true);',
      '  }',
      '  query = signal("");',
      '  results = computed(() => searchSettings(entries, this.query(), (key: string) => key));',
      '  summary = computed(() => this.results().map((row: {label:string}) => row.label).join(" / ") || "No matches");',
      '  input?: HTMLInputElement;',
      '  inputs = 0; reads = 0; checks = 0;',
      '  read(event: Event) { this.reads++; return event.target; }',
      '  search(event: Event, field: HTMLInputElement) {',
      '    this.inputs++;',
      '    if (!(event.target instanceof HTMLInputElement) || event.target !== field ||',
      '        !(this.read(event) instanceof HTMLInputElement) || this.reads !== this.inputs ||',
      '        !(field instanceof Node) || !(field instanceof Element) || !(field instanceof HTMLElement) ||',
      '        field instanceof HTMLButtonElement || !shadowed(field)) throw Error("Input guard");',
      '    if (document.activeElement !== field || (this.input && this.input !== field) ||',
      '        !field.matches(\'input[type="search"]\')) throw Error("Input focus or identity");',
      '    const group = field.closest(\'div, [role="group"]\');',
      '    if (group !== field.parentElement || !group) throw Error("Expected the nearest group");',
      '    const anchor = Array.from(group.childNodes).find(n => n.nodeType === 8);',
      '    if (!(anchor instanceof Node) || anchor instanceof Element || anchor instanceof HTMLElement)',
      '      throw Error("Comment guard");',
      '    this.input = field;',
      '    this.query.set(event.target.value);',
      '  }',
      '  clear(event: Event, field: HTMLInputElement) {',
      '    const target = event.target;',
      '    if (!(target instanceof HTMLButtonElement) || target instanceof HTMLInputElement ||',
      '        field !== this.input || this.reads !== this.inputs) throw Error("Button guard");',
      '    const text = target.childNodes[0];',
      '    if (!(text instanceof Node) || text.nodeType !== 3 || text instanceof Element ||',
      '        text instanceof HTMLElement) throw Error("Text guard");',
      '    this.checks++;',
      '    this.query.set("");',
      '  }',
      '  ngOnDestroy() {',
      '    window.removeEventListener("focus",this.enter);',
      '    this.reset();',
      '    this.cleaned = !this.hasDay();',
      '    console.log("PASS guards destroy " + this.checks);',
      '  }',
      '}',
      'void bootstrapApplication(Page);',
    ].join('\n'),
    'src/page.html':[
      '<div><section role="group" [class.concealed]="hidden()">',
      '  @if (leading()) { <input value="Сосед"> }',
      '  <input id="search" #field type="search" placeholder="Search" [value]="query()" (input)="search($event, field)" (focus)="focused(field)">',
      '  <button (click)="clear($event, field)">Clear</button>',
      '  @if (query()) { <p>{{summary()}}</p> } @else { <p class="ready">Ready</p> }',
      '  @if (show()) { <button #row (click)="remove(row,field)">Remove row</button> }',
      '  <button (click)="selectSearch()">Select search</button>',
      '  @if (redirect()) { <input id="alternate" value="Other"> }',
      '  <p>Neighbor {{neighbor()}}</p>',
      '  @if (restored()) { <p>Restored</p> }',
      '  <p>{{active() ? "Active" : "Inactive"}}</p>',
      '</section></div>',
    ].join('\n'),
    'src/page.css':'section { gap: 8px; } p { color: #123456; } .concealed { display: none; }',
    'src/styles.css':[
      'app-root { display:block; } html.loading, body.loading { display:none; }',
      'body.day:has(.ready) .ready { color: #176653; }',
      'body:focus-within .ready { background-color: #eef4fb; }',
      'body.night .ready { color: #9a3154; }',
      'html.contrast > body.day > app-root.shell .ready { color: #522879; }',
      'body.shell .ready, app-root.day .ready, app-root.night .ready { color: #ff0000; }',
    ].join('\n'),
  }
  assert.doesNotMatch(JSON.stringify(fixture),/angular-nona-compat|nona:|native-platform:|<n-/)
  const output = join(tools,'guards-native')
  assert.ok(!existsSync(output),'Expected a fresh output directory at ' + output)
  const dir = mkdtempSync(tools + '-guards-test-')
  try {
    mkdirSync(join(dir,'src'))
    writeFileSync(join(dir,'src/search-settings.js'),helper,{flag:'wx'})
    for (const [name,data] of Object.entries(fixture)) {
      writeFileSync(join(dir,name),typeof data === 'string' ? data : JSON.stringify(data),{flag:'wx'})
    }
    function npm(...args) {
      const options = {cwd:dir,stdio:'inherit'}
      if (process.env.npm_execpath) execFileSync(process.execPath,[process.env.npm_execpath,...args],options)
      else execFileSync('npm',args,options)
    }
    npm('ci','--offline','--ignore-scripts','--no-audit','--no-fund')
    assert.ok(!existsSync(join(dir,'node_modules/angular-nona-compat')))
    npm('run','build','--offline','--ignore-scripts')
    assert.equal(hash(join(dir,'src/search-settings.js')),sha(helper))
    const before = snapshot(dir)
    const build = spawnSync(process.execPath,[cli,dir,basename(output),...elf ? ['--elf'] : []],
      {cwd:tools,encoding:'utf8',timeout:elf ? 1000000 : 75000})
    assert.deepEqual(snapshot(dir),before)
    assert.ifError(build.error)
    assert.equal(build.status,0,build.stderr.slice(-2400))
    const proof = json(join(output,'native.json'))
    const inspection = json(join(output,'inspection.json'))
    assert.equal(inspection.ngcExit,0)
    assert.deepEqual(proof.input,inspection.input)
    assert.equal(proof.input.count,Object.keys(fixture).length + 1)
    assert.equal(proof.versions['@angular/core'],'21.2.20')
    assert.ok(proof.styles.some(sheet => sheet.name === 'src/styles.css'))
    assert.deepEqual(proof.styleSites,inspection.globals.filter(s => s.adapter === 'pageClass'))
    assert.deepEqual(new Set(proof.styleSites.map(s => s.key)),new Set([
      'document.body.classList.add','document.body.classList.remove',
      'document.body.classList.contains','document.body.classList.toggle',
      'document.documentElement.classList.toggle',
    ]))
    assert.ok(proof.styleSites.every(s => s.module === 'src/main.js' && s.line > 0 && s.column > 0))
    const guards = proof.treeSites.filter(s => s.adapter === 'typeGuard')
    assert.deepEqual(new Set(guards.map(s => s.key)),
      new Set(['Node','Element','HTMLElement','HTMLInputElement','HTMLButtonElement']))
    assert.ok(guards.every(s => s.module === 'src/main.js' && s.line > 0 && s.column > 0))
    const aot = {}
    assert.deepEqual(proof.treeSites.filter(s=>s.module==='src/focus.js').map(s=>s.key),
      ['document.documentElement','document.body','document.activeElement'])
    assert.ok(proof.treeSites.some(s => s.key === 'document.hasFocus'))
    assert.equal(proof.eventSites.filter(s=>s.event==='focus').length,2)
    assert.deepEqual(proof.selectSites.map(s=>[s.module,s.key]),[['src/main.js','select'],['src/main.js','select']])
    assert.ok(proof.treeSites.some(s=>s.key==='document.querySelector' && s.adapter==='lookup'))
    assert.match(readFileSync(join(output,'application.js'),'utf8'),/gtk_editable_select_region/)
    for (const name of ['src/main.js','src/search-settings.js','src/focus.js']) {
      aot[name] = hash(join(dir,'dist',name))
      assert.equal(hash(join(output,'aot',name)),aot[name],name)
      assert.ok(proof.application.includes(name))
    }
    assert.ok(!proof.dependencies.some(d => /node_modules\/(?:electron|zone\.js|@angular\/platform-browser)/.test(d)))
    assert.equal(hash(join(output,'application.js')),proof.jsSha256)
    if (elf) assert.equal(hash(join(output,'application')),proof.elf.sha256)
    const run = spawnSync(process.execPath,[memory,'guards'],{cwd:output,encoding:'utf8',timeout:15000})
    assert.ifError(run.error)
    assert.equal(run.status,0,run.stderr.slice(-2000))
    const destroy = run.stdout.split(/\r?\n/).filter(s => s.startsWith('PASS guards destroy'))
    assert.deepEqual(destroy,['PASS guards destroy 1'])
    console.log(run.stdout)
    assert.deepEqual(snapshot(dir),before)
    if (keep) {
      const evidence = {file,blob,helperSha256:sha(helper),origin:elf ? 'Desktop AOT' : 'ts.transpileModule',
        layout,layoutBlob,predicateSha256:sha(predicate),unchangedEntries:before.length,
        versions:proof.versions,input:proof.input,inputLock:hash(join(dir,'package-lock.json')),
        aot,styleSites:proof.styleSites,selectSites:proof.selectSites,buildExit:build.status,
        js:proof.jsSha256,elf:proof.elf,memoryExit:run.status,destroy}
      writeFileSync(join(output,'guards-proof.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
      console.log('Target ' + basename(output))
    }
  } finally {
    rmSync(dir,{recursive:true,force:true})
    if (!keep) rmSync(output,{recursive:true,force:true})
    assert.equal(hash(join(upstream,file)),sha(original))
    assert.equal(hash(join(upstream,layout)),sha(layoutSource))
    if (elf) {
      assert.equal(hash(emitted(file)),sha(helper))
      assert.equal(hash(emitted(layout)),sha(source))
    }
  }
})
