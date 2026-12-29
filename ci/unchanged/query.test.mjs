import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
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

function snapshot(dir) {
  return readdirSync(dir,{recursive:true,withFileTypes:true}).map(item => {
    const name = join(item.parentPath,item.name)
    assert.ok(item.isDirectory() || item.isFile())
    return [relative(dir,name),item.isDirectory() ? null : sha(readFileSync(name))]
  }).sort()
}

// Exercise the upstream directive and CDK's fixed-size strategy. The host only
// projects rows into the selector used by the directive. There is no CDK viewport.
test('sample projected rows with the original CipherListVirtualScroll directive', () => {
  const file = 'libs/angular/src/directives/cipherListVirtualScroll.directive.ts'
  const original = readFileSync(join(client,file))
  const blob = createHash('sha1').update('blob ' + original.length + '\0').update(original).digest('hex')
  assert.equal(blob,'8e7b5cc204d643aa0a3e88f722895d49cc0dbad6')
  const packages = Object.fromEntries(['@angular/core','@angular/common','@angular/compiler',
    '@angular/compiler-cli','@angular/platform-browser','@angular/cdk','typescript'].map(name =>
      ['node_modules/' + name,{version:require(name + '/package.json').version}]))
  const cdk = packages['node_modules/@angular/cdk'].version
  assert.equal(cdk,'21.2.9')
  const fixture = {
    'angular.json': {projects:{query:{projectType:'application',architect:{build:{
      options:{browser:'src/main.ts',tsConfig:'tsconfig.json'},
    }}}}},
    'package.json': {name:'query-test',private:true},
    'package-lock.json': {packages},
    'tsconfig.json': {compilerOptions:{target:'ES2016',module:'ES2020',moduleResolution:'bundler',
      lib:['ES2021','DOM'],
      strict:true,types:[],skipLibCheck:true,experimentalDecorators:true},files:['src/main.ts'],
      angularCompilerOptions:{strictTemplates:true}},
    'src/main.ts': [
      'import {Component, ViewChild, signal} from "@angular/core";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      'import {CipherListVirtualScroll} from "./cipherListVirtualScroll.directive";',
      '@Component({selector:"cdk-virtual-scroll-viewport",standalone:true,template:"<ng-content />"})',
      'class Projection {}',
      '@Component({selector:"app-root",standalone:true,imports:[Projection, CipherListVirtualScroll],',
      '  templateUrl:"./page.html",styleUrl:"./page.css"})',
      'class Page {',
      '  @ViewChild(CipherListVirtualScroll) sizing!: CipherListVirtualScroll;',
      '  rows = signal(["A","B"]);',
      '  tall = signal(false);',
      '  result = signal("Ready");',
      '  saved?: NodeListOf<HTMLElement>;',
      '  remove() { this.rows.update(rows => rows.slice(1)); }',
      '  measure() {',
      '    const rows = document.querySelectorAll<HTMLElement>(".virtual-scroll-item");',
      '    const first = document.querySelector<HTMLElement>("cdk-virtual-scroll-viewport .virtual-scroll-item");',
      '    if ((rows[0] ?? null) !== first || rows.item(0) !== first) throw Error("Unexpected first row");',
      '    this.saved ??= rows;',
      '    this.sizing.checkAndUpdateItemSize();',
      '    this.result.set("Rows " + rows.length + " size " + this.sizing.itemSize +',
      '      " saved " + this.saved.length + " width " + (first?.offsetWidth ?? 0));',
      '  }',
      '  ngOnDestroy() { console.log("PASS query destroyed"); }',
      '}',
      'void bootstrapApplication(Page);',
    ].join('\n'),
    'src/page.html': [
      '<button (click)="measure()">Measure</button>',
      '<button (click)="tall.set(true)">Grow</button>',
      '<button (click)="remove()">Remove first</button>',
      '<p>{{result()}}</p>',
      '<cdk-virtual-scroll-viewport [itemSize]="17">',
      '  @for (row of rows(); track row) {',
      '    <p class="virtual-scroll-item" [class.tall]="row === \'A\' && tall()">' +
           'Row {{row}}{{row === "A" && tall() ? " tall" : ""}}</p>',
      '  } @empty { <p>Empty list</p> }',
      '</cdk-virtual-scroll-viewport>',
    ].join('\n'),
    'src/page.css': '.virtual-scroll-item { height:43px; } .virtual-scroll-item.tall { height:61px; }',
  }
  const dir = mkdtempSync(join(tools,'query-test-'))
  const output = elf ? join(tools,'query-native') : dir + '-build'
  try {
    mkdirSync(join(dir,'src'))
    writeFileSync(join(dir,'src',basename(file)),original,{flag:'wx'})
    for (const [name,data] of Object.entries(fixture)) {
      writeFileSync(join(dir,name),typeof data === 'string' ? data : JSON.stringify(data),{flag:'wx'})
    }
    const before = snapshot(dir)
    const build = spawnSync(process.execPath,[cli,dir,basename(output),...elf ? ['--elf'] : []],
      {cwd:tools,encoding:'utf8',timeout:elf ? 1000000 : 75000})
    assert.deepEqual(snapshot(dir),before)
    assert.ifError(build.error)
    assert.equal(build.status,0,build.stderr.slice(-2400))
    const proof = JSON.parse(readFileSync(join(output,'native.json'),'utf8'))
    assert.equal(proof.input.count,Object.keys(fixture).length + 1)
    const emitted = 'src/cipherListVirtualScroll.directive.js'
    assert.ok(proof.application.includes(emitted))
    assert.ok(proof.dependencies.some(d => d.startsWith('node_modules/@angular/cdk/')))
    assert.ok(proof.dependencies.every(d => !/node_modules\/(?:electron|zone\.js|@angular\/platform-browser)\//.test(d)))
    const code = readFileSync(join(output,'aot',emitted),'utf8')
    assert.match(code,/document\.querySelector\(/)
    assert.match(code,/\.offsetHeight/)
    const sites = proof.treeSites
    const reads = name => sites.filter(site => site.module === name).map(site => site.key).sort()
    assert.deepEqual(reads(emitted),['document.querySelector'])
    assert.deepEqual(reads('src/main.js'),['document.querySelector','document.querySelectorAll'])
    assert.equal(sha(readFileSync(join(output,'application.js'))),proof.jsSha256)
    if (elf) assert.equal(sha(readFileSync(join(output,'application'))),proof.elf.sha256)
    const exits = []
    for (const mode of ['--close','--destroy']) {
      const run = spawnSync(process.execPath,[memory,'query',mode],{cwd:output,encoding:'utf8',timeout:15000})
      assert.ifError(run.error)
      assert.equal(run.status,0,run.stderr.slice(-1800))
      assert.equal(run.stdout.split(/\r?\n/).filter(s => s === 'PASS query destroyed').length,1)
      console.log(mode,run.stdout)
      exits.push(run.status)
    }
    assert.deepEqual(snapshot(dir),before)
    const evidence = {file,blob,angular:proof.versions['@angular/core'],cdk,js:proof.jsSha256,
      elf:proof.elf,memoryExits:exits,sites}
    if (elf || keep) {
      writeFileSync(join(output,'query-proof.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
      console.log('Target ' + basename(output))
    }
  } finally {
    rmSync(dir,{recursive:true,force:true})
    if (!elf && !keep) rmSync(output,{recursive:true,force:true})
    assert.equal(sha(readFileSync(join(client,file))),sha(original))
  }
})
