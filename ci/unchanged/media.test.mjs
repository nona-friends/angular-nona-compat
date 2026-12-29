import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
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
test('original Angular breakpoint helper and native media conditions', () => {
  const file = 'libs/components/src/utils/responsive-utils.ts'
  const original = readFileSync(join(client,file))
  const blob = createHash('sha1').update('blob ' + original.length + '\0').update(original).digest('hex')
  assert.equal(blob,'df1d0cedd3121166fdedf229332318dae052a9ef')
  const dir = mkdtempSync(join(tools,'media-test-'))
  const output = elf ? join(tools,'media-native') : dir + '-build'
  const packages = Object.fromEntries(['@angular/core','@angular/common','@angular/compiler',
    '@angular/compiler-cli','@angular/platform-browser','typescript'].map(name =>
      ['node_modules/' + name,{version:require(name + '/package.json').version}]))
  const fixture = {
    'angular.json': {projects:{media:{projectType:'application',architect:{build:{
      options:{browser:'src/main.ts',tsConfig:'tsconfig.json'},
    }}}}},
    'package.json': {name:'media-test',private:true},
    'package-lock.json': {packages},
    'tsconfig.json': {compilerOptions:{target:'ES2022',module:'ESNext',moduleResolution:'bundler',
      strict:true,types:[],skipLibCheck:true,experimentalDecorators:true},files:['src/main.ts'],
      angularCompilerOptions:{strictTemplates:true}},
    'src/main.ts': [
      'import {Component, signal} from "@angular/core";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      'import {fromEvent} from "rxjs";',
      'import {isAtOrLargerThanBreakpoint, isAtOrLargerThanBreakpointSignal} from "./responsive-utils";',
      '@Component({selector:"app-root",standalone:true,templateUrl:"./page.html",styleUrl:"./page.css"})',
      'class Page {',
      '  wide = isAtOrLargerThanBreakpointSignal("md");',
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
      '<p>{{wide() ? "Wide" : "Compact"}} {{changes()}}</p>',
      '<p class="marker">Marker</p>',
      '<p class="narrow">Narrow rules</p>',
      '<p class="wide">Wide rules</p>',
    ].join('\n'),
    'src/page.css': [
      '.wide { display:none; } .marker { color:#123456; }',
      '@media screen and (min-width: 700px) {',
      '  .marker { color:#2468ab; }',
      '  @media (max-height: 550px) { .marker { color:#abcdef; } }',
      '}',
      '@media (min-width:768px) { .wide { display:block; } .narrow { display:none; } }',
      '@media print { .marker { display:none; } }',
    ].join('\n'),
  }
  const snapshot = () => readdirSync(dir,{recursive:true,withFileTypes:true})
    .map(item => item.isDirectory() ? [item.name] :
      [join(item.parentPath,item.name),readFileSync(join(item.parentPath,item.name))]).sort()
  try {
    mkdirSync(join(dir,'src'))
    writeFileSync(join(dir,'src/responsive-utils.ts'),original)
    for (const [name,data] of Object.entries(fixture)) {
      writeFileSync(join(dir,name),typeof data === 'string' ? data : JSON.stringify(data))
    }
    const before = snapshot()
    const build = spawnSync(process.execPath,[cli,dir,basename(output),...elf ? ['--elf'] : []],
      {cwd:tools,encoding:'utf8',timeout:elf ? 1000000 : 75000})
    assert.ifError(build.error)
    assert.deepEqual(snapshot(),before)
    assert.equal(build.status,0,build.stderr.slice(-2400))
    const proof = JSON.parse(readFileSync(join(output,'native.json'),'utf8'))
    assert.equal(proof.input.count,Object.keys(fixture).length+1)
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
    const evidence = {file,blob,angular:proof.versions['@angular/core'],js:proof.jsSha256,
      elf:proof.elf,memoryExits:exits,sites}
    if (elf) assert.match(proof.elf.sha256,/^[a-f0-9]{64}$/)
    if (elf || keep) {
      writeFileSync(join(output,'media-proof.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
      console.log('Target ' + basename(output))
    }
  } finally {
    assert.deepEqual(readFileSync(join(client,file)),original)
    rmSync(dir,{recursive:true,force:true})
    if (!elf && !keep) rmSync(output,{recursive:true,force:true})
  }
})
