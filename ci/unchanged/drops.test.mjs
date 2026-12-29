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

test('original Desktop preventDefault listeners require explicit GTK drop rejection', () => {
  const file = 'apps/desktop/src/app/main.ts'
  const original = readFileSync(join(upstream,file))
  const blob = createHash('sha1').update('blob ' + original.length + '\0').update(original).digest('hex')
  assert.equal(blob,'f5423ada40f0d543a867667611fc9fb99e8b9c10')
  // Copy only the two adjacent statements verbatim, without the Desktop bootstrap.
  const source = original.toString('utf8')
  const events = ['dragover','drop']
  const sites = [...source.matchAll(/^document\.addEventListener\("(dragover|drop)", \(event\) => event\.preventDefault\(\)\);$/gm)]
  assert.deepEqual(sites.map(match=>match[1]),events)
  assert.equal(sites[0].index + sites[0][0].length + 1,sites[1].index)
  const listeners = source.slice(sites[0].index,sites[1].index + sites[1][0].length)
  const {manifest,lock} = buildProfile(json(join(upstream,'package-lock.json')),[
    '@angular/core','@angular/common','@angular/compiler','@angular/compiler-cli',
    '@angular/platform-browser','typescript','rxjs','tslib',
  ])
  manifest.name = lock.name = lock.packages[''].name = 'drops-test'
  manifest.scripts = {build:'ngc -p tsconfig.json'}
  for (const [name,version] of Object.entries(manifest.dependencies)) {
    if (name.startsWith('@angular/')) assert.equal(version,'21.2.20',name)
    assert.equal(json(join(tools,'node_modules',name,'package.json')).version,version,name)
  }
  const main = [
    'import {Component, signal} from "@angular/core";',
    'import {bootstrapApplication} from "@angular/platform-browser";',
    'let destroyed = 0;',
    '@Component({standalone:true,selector:"app-root",templateUrl:"./page.html",styleUrl:"./page.css"})',
    'class Page {',
    '  alternate = signal(false);',
    '  status = signal("Ready");',
    '  replace() { this.alternate.update(value => !value); this.status.set("Replaced"); }',
    '  input(value:string) { this.status.set("Input " + value); }',
    '  ngOnDestroy() { console.log("PASS drops destroy " + (++destroyed)); }',
    '}',
    'void bootstrapApplication(Page);',
  ]
  const fixture = {
    'angular.json':{projects:{drops:{projectType:'application',architect:{build:{
      options:{browser:'src/main.ts',tsConfig:'tsconfig.json'},
    }}}}},
    'package.json':manifest,
    'package-lock.json':lock,
    // Match the CLI's --source-locations mode, including the JS sourceMappingURL.
    'tsconfig.json':{compilerOptions:{target:'ES2022',module:'ESNext',moduleResolution:'bundler',
      rootDir:'.',outDir:'dist',sourceMap:true,strict:true,types:[],skipLibCheck:true,experimentalDecorators:true},
      files:['src/main.ts'],angularCompilerOptions:{strictTemplates:true}},
    'src/main.ts':[...main,listeners,''].join('\n'),
    'src/page.html':[
      '@if (alternate()) {',
      '  <input type="text" value="safe" #second (input)="input(second.value)">',
      '} @else {',
      '  <input type="text" value="safe" #first (input)="input(first.value)">',
      '}',
      '<button (click)="replace()">Replace field</button>',
      '<p>{{ status() }}</p>',
    ].join('\n'),
    'src/page.css':'p { color: #123456; }',
  }
  assert.doesNotMatch(JSON.stringify(fixture),/angular-nona-compat|nona:|native-platform:|<n-/)
  const output = join(tools,'drops-native')
  const blocked = join(tools,'drops-blocked')
  for (const path of [output,blocked]) assert.ok(!existsSync(path),'Expected a fresh output directory at ' + path)
  const dir = mkdtempSync(tools + '-drops-test-')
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
    assert.equal(hash(join(dir,'src/main.ts')),sha(fixture['src/main.ts']))
    const aot = hash(join(dir,'dist/src/main.js'))
    const before = snapshot(dir)
    function compile(target,...flags) {
      const result = spawnSync(process.execPath,[cli,dir,basename(target),'--source-locations',...flags],
        {cwd:tools,encoding:'utf8',timeout:flags.includes('--elf') ? 1000000 : 75000})
      assert.deepEqual(snapshot(dir),before)
      assert.ifError(result.error)
      return result
    }

    const refused = compile(blocked)
    assert.equal(refused.status,2,refused.stderr.slice(-2400))
    const denied = json(join(blocked,'inspection.json'))
    const requirements = json(join(blocked,'requirements.json'))
    assert.equal(denied.ngcExit,0)
    assert.equal(denied.nativeLink,'blocked')
    assert.equal(hash(join(blocked,'aot/src/main.js')),aot)
    assert.equal(requirements.entry,'src/main.ts')
    assert.deepEqual(requirements.input,denied.input)
    assert.deepEqual(requirements.imports,[])
    assert.deepEqual(requirements.globals.map(s=>[s.module,s.key,s.event,s.source]),
      events.map((event,index)=>['src/main.js','document.addEventListener',event,
        {file:'src/main.ts',line:main.length + 1 + index,column:1}]))
    assert.ok(requirements.globals.every(s=>!s.adapter && s.line>0 && s.column>0))
    for (const file of ['application','application.js','native.json','platform']) {
      assert.ok(!existsSync(join(blocked,file)),file)
    }

    const build = compile(output,'--gtk-reject-drops',...elf ? ['--elf'] : [])
    assert.equal(build.status,0,build.stderr.slice(-2400))
    const inspection = json(join(output,'inspection.json'))
    const proof = json(join(output,'native.json'))
    assert.equal(inspection.ngcExit,0)
    assert.equal(inspection.nativeLink,'linked')
    assert.ok(!existsSync(join(output,'requirements.json')))
    assert.equal(hash(join(output,'aot/src/main.js')),aot)
    assert.ok(proof.application.includes('src/main.js'))
    assert.deepEqual(proof.input,inspection.input)
    assert.deepEqual(proof.input,denied.input)
    assert.equal(proof.input.count,Object.keys(fixture).length)
    assert.equal(proof.versions['@angular/core'],'21.2.20')
    assert.equal(proof.dropPolicy,'gtk-reject-external')
    assert.deepEqual(proof.dropSites,requirements.globals.map(({module,key,event,line,column}) =>
      ({module,key,event,adapter:'rejectDrop',line,column})))
    assert.ok(!proof.dependencies.some(d=>/node_modules\/(?:electron|zone\.js|@angular\/platform-browser)/.test(d)))
    const js = readFileSync(join(output,'application.js'),'utf8')
    assert.equal(sha(js),proof.jsSha256)
    assert.match(js,/(?:process\.getBuiltinModule\(\s*|\bfrom\s*|\bimport\s*)["']nona:ffi["']/)
    assert.doesNotMatch(js,/document\.addEventListener\(\s*["'](?:dragover|drop)["']/)
    if (elf) assert.equal(hash(join(output,'application')),proof.elf.sha256)
    else assert.equal(proof.elf,null)
    if (keep) {
      const evidence = {file,blob,listenersSha256:sha(listeners),versions:proof.versions,input:proof.input,
        unchangedEntries:before.length,inputLock:hash(join(dir,'package-lock.json')),aot,
        refusedExit:refused.status,requirements:requirements.globals,buildExit:build.status,
        dropPolicy:proof.dropPolicy,dropSites:proof.dropSites,js:proof.jsSha256,elf:proof.elf}
      writeFileSync(join(output,'drops-proof.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
      console.log('Target ' + basename(output))
    }
  } finally {
    rmSync(dir,{recursive:true,force:true})
    rmSync(blocked,{recursive:true,force:true})
    if (!keep) rmSync(output,{recursive:true,force:true})
    assert.equal(hash(join(upstream,file)),sha(original))
  }
})
