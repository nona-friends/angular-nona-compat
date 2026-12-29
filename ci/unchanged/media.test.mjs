import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {basename, join, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'
import {buildProfile} from './lock.mjs'

const tools = resolve(process.argv[2] ?? 'out/desktop-tools')
const client = resolve(process.argv[3] ?? join(tools,'client'))
const cli = process.argv[4] && !process.argv[4].startsWith('--') ? resolve(process.argv[4]) :
  join(tools,'node_modules/angular-nona-compat/workspace-cli.mjs')
const require = createRequire(join(tools,'package.json'))
const elf = process.argv.includes('--elf')
const keep = process.argv.includes('--keep')
const baseline = keep || elf
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const memory = fileURLToPath(new URL('./memory.mjs',import.meta.url))

// The real source is an input only in a scratch workspace. Its own project
// and imports are never rewritten. Do not publish a copy or a built bundle.
test('original Angular breakpoint and root font helpers with native media conditions', () => {
  const file = 'libs/components/src/utils/responsive-utils.ts'
  const original = readFileSync(join(client,file))
  const blob = createHash('sha1').update('blob ' + original.length + '\0').update(original).digest('hex')
  assert.equal(blob,'df1d0cedd3121166fdedf229332318dae052a9ef')
  const fontFile = 'libs/components/src/shared/root-font-size.ts'
  const font = readFileSync(join(client,fontFile))
  const fontBlob = createHash('sha1').update('blob ' + font.length + '\0').update(font).digest('hex')
  assert.equal(fontBlob,'8f690991e4827d495dae5584f133539d1eb98395')
  const dir = mkdtempSync(baseline ? tools + '-media-' : join(tools,'media-test-'))
  const output = elf ? join(tools,'media-native') : join(tools,basename(dir) + '-build')
  assert.ok(!existsSync(output))
  const packages = Object.fromEntries(['@angular/core','@angular/common','@angular/compiler',
    '@angular/compiler-cli','@angular/platform-browser','typescript'].map(name =>
      ['node_modules/' + name,{version:require(name + '/package.json').version}]))
  const fixture = {
    'angular.json': {projects:{media:{projectType:'application',architect:{build:{
      options:{browser:'src/main.ts',tsConfig:'tsconfig.json',styles:['src/typography.css']},
    }}}}},
    'package.json': {name:'media-test',private:true},
    'package-lock.json': {packages},
    'tsconfig.json': {compilerOptions:{target:'ES2022',module:'ESNext',moduleResolution:'bundler',
      rootDir:'.',outDir:'dist',
      strict:true,types:[],skipLibCheck:true,experimentalDecorators:true},files:['src/main.ts'],
      angularCompilerOptions:{strictTemplates:true}},
    'src/main.ts': [
      'import {Component, signal} from "@angular/core";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      'import {takeUntilDestroyed, toSignal} from "@angular/core/rxjs-interop";',
      'import {fromEvent, map, startWith} from "rxjs";',
      'import {isAtOrLargerThanBreakpoint, isAtOrLargerThanBreakpointSignal} from "./responsive-utils";',
      'import {getRootFontSizePx, remToPx} from "./root-font-size";',
      'const initial = getRootFontSizePx();',
      '@Component({selector:"app-root",standalone:true,templateUrl:"./page.html",styleUrl:"./page.css"})',
      'class Page {',
      '  wide = isAtOrLargerThanBreakpointSignal("md");',
      '  small = toSignal(fromEvent(window,"resize").pipe(',
      '    map(() => window.innerWidth), startWith(window.innerWidth), map(width => width < 681)',
      '  ),{requireSync:true});',
      '  active = signal(false);',
      '  focused = fromEvent(window,"focus").pipe(takeUntilDestroyed()).subscribe(()=>this.active.set(true));',
      '  blurred = fromEvent(window,"blur").pipe(takeUntilDestroyed()).subscribe(()=>this.active.set(false));',
      '  keys = fromEvent<KeyboardEvent>(document,"keyup");',
      '  last = toSignal(this.keys.pipe(map(e=>e.key)),{initialValue:"none"});',
      '  initialSize = initial;',
      '  measure() { return remToPx(1.5, getRootFontSizePx()); }',
      '  read() { return isAtOrLargerThanBreakpoint("md"); }',
      '  changes = signal(0);',
      '  query = window.matchMedia("(min-width: 768px)");',
      '  subscription = fromEvent<MediaQueryListEvent>(this.query,"change").subscribe(event=>{',
      '    if(event.matches!==this.read()) throw Error("stale query");',
      '    this.changes.update(n=>n+1);',
      '  });',
      '  ngOnDestroy(){ this.subscription.unsubscribe(); console.log("PASS responsive destroyed"); }',
      '}',
      'void bootstrapApplication(Page);',
    ].join('\n'),
    'src/page.html': [
      '<button>Retained</button>',
      '<p>{{small() ? "Small" : "Large"}}</p>',
      '<p>{{active() ? "Active" : "Inactive"}}</p>',
      '<p>Key {{last()}}</p>',
      '<p>{{wide() ? "Wide" : "Compact"}} {{changes()}}</p>',
      '<p class="marker">Marker</p>',
      '<p>Size {{ initialSize }} / {{ measure() }}</p>',
      '<p class="narrow">Narrow rules</p>',
      '<p class="wide">Wide rules</p>',
    ].join('\n'),
    'src/typography.css': [
      'body { font-size: 13PX; }',
      ':root { --reading-size: 14PX; font-size: var(--reading-size); background-color:#f4f7fa; }',
      '@media (min-width:768px) { :root { font-size: 112.5%; } body { background:#fbf7ee; } }',
    ].join('\n'),
    'src/page.css': [
      '.wide { display:none; } .marker { color:#123456; font-size:1.5REM; }',
      '@media screen and (min-width: 700px) {',
      '  .marker { color:#2468ab; }',
      '  @media (max-height: 550px) { .marker { color:#abcdef; } }',
      '}',
      '@media (min-width:768px) { .wide { display:block; } .narrow { display:none; } }',
      '@media print { .marker { display:none; } }',
    ].join('\n'),
  }
  const snapshot = () => readdirSync(dir,{recursive:true,withFileTypes:true}).map(item => {
    const path = join(item.parentPath,item.name)
    const signature = item.isSymbolicLink() ? 'link:' + readlinkSync(path) : item.isDirectory() ? null : sha(path)
    return [relative(dir,path),signature]
  }).sort()
  try {
    if (baseline) {
      const {manifest,lock} = buildProfile(JSON.parse(readFileSync(join(client,'package-lock.json'),'utf8')),
        ['@angular/core','@angular/common','@angular/compiler','@angular/compiler-cli',
          '@angular/platform-browser','typescript','rxjs','tslib'])
      assert.equal(manifest.dependencies['@angular/core'],'21.2.20')
      fixture['package.json'] = manifest
      fixture['package-lock.json'] = lock
    }
    mkdirSync(join(dir,'src'))
    writeFileSync(join(dir,'src/responsive-utils.ts'),original)
    writeFileSync(join(dir,'src/root-font-size.ts'),font)
    for (const [name,data] of Object.entries(fixture)) {
      writeFileSync(join(dir,name),typeof data === 'string' ? data : JSON.stringify(data))
    }
    const aot = {}
    if (baseline) {
      const args = ['ci','--offline','--ignore-scripts','--no-audit','--no-fund']
      const options = {cwd:dir,stdio:'inherit'}
      if (process.env.npm_execpath) execFileSync(process.execPath,[process.env.npm_execpath,...args],options)
      else execFileSync('npm',args,options)
      assert.ok(!existsSync(join(dir,'node_modules/angular-nona-compat')))
      const compiler = join(dir,'node_modules/@angular/compiler-cli')
      const ngc = JSON.parse(readFileSync(join(compiler,'package.json'),'utf8')).bin.ngc
      execFileSync(process.execPath,[join(compiler,ngc),'-p','tsconfig.json'],options)
      for (const file of ['src/main.js','src/responsive-utils.js','src/root-font-size.js']) {
        aot[file] = sha(join(dir,'dist',file))
      }
    }
    const before = snapshot()
    const build = spawnSync(process.execPath,[cli,dir,basename(output),...elf ? ['--elf'] : []],
      {cwd:tools,encoding:'utf8',timeout:elf ? 1000000 : 75000})
    assert.ifError(build.error)
    assert.deepEqual(snapshot(),before)
    assert.equal(build.status,0,build.stderr.slice(-2400))
    for (const [file,digest] of Object.entries(aot)) assert.equal(sha(join(output,'aot',file)),digest,file)
    const proof = JSON.parse(readFileSync(join(output,'native.json'),'utf8'))
    assert.equal(proof.input.count,Object.keys(fixture).length+2)
    const rxjs = proof.eventSites.filter(site=>site.rxjs)
    assert.deepEqual(rxjs.map(s=>[s.module,s.key,s.event]),[
      ['src/main.js','window','resize'],['src/main.js','window','focus'],
      ['src/main.js','window','blur'],['src/main.js','document','keyup'],
    ])
    assert.ok(proof.dependencies.some(d=>d.startsWith('node_modules/rxjs/')))
    assert.ok(proof.application.includes('src/root-font-size.js'))
    const fontSites = proof.styleSites.filter(s=>s.module==='src/root-font-size.js')
    assert.deepEqual(fontSites.map(s=>s.key),['document','getComputedStyle','document.documentElement'])
    assert.match(readFileSync(join(output,'aot/src/root-font-size.js'),'utf8'),
      /getComputedStyle\(document\.documentElement\)\.fontSize/)
    assert.ok(proof.application.includes('src/responsive-utils.js'))
    const sites = proof.mediaSites.filter(s=>s.module==='src/responsive-utils.js')
    assert.equal(sites.filter(s=>s.guard).length,4)
    assert.deepEqual(sites.filter(s=>!s.guard).map(s=>s.query),['(min-width: {value}px)','(min-width: {value}px)'])
    assert.ok(proof.dependencies.every(d=>!d.includes('node_modules/@angular/platform-browser/')))
    assert.match(readFileSync(join(output,'aot/src/responsive-utils.js'),'utf8'),/window\.matchMedia/)
    const exits = []
    for (const mode of ['--close','--destroy']) {
      const run = spawnSync(process.execPath,[memory,'media',mode],{cwd:output,encoding:'utf8',timeout:15000})
      assert.ifError(run.error)
      assert.equal(run.status,0,run.stderr.slice(-1800))
      assert.equal(run.stdout.split(/\r?\n/).filter(s=>s==='PASS responsive destroyed').length,1)
      console.log(mode,run.stdout)
      exits.push(run.status)
    }
    assert.deepEqual(snapshot(),before)
    const evidence = {file,blob,fontFile,fontBlob,fontSites,angular:proof.versions['@angular/core'],js:proof.jsSha256,
      elf:proof.elf,memoryExits:exits,rxjs,sites,aot,unchangedEntries:before.length}
    if (elf) assert.match(proof.elf.sha256,/^[a-f0-9]{64}$/)
    if (elf || keep) {
      writeFileSync(join(output,'media-proof.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
      console.log('Target ' + basename(output))
    }
  } finally {
    assert.deepEqual(readFileSync(join(client,file)),original)
    assert.deepEqual(readFileSync(join(client,fontFile)),font)
    rmSync(dir,{recursive:true,force:true})
    if (!elf && !keep) rmSync(output,{recursive:true,force:true})
  }
})
