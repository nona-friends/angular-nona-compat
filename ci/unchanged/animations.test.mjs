import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync} from 'node:fs'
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
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const json = path => JSON.parse(readFileSync(path,'utf8'))

function snapshot(dir) {
  return readdirSync(dir,{recursive:true,withFileTypes:true}).map(item => {
    const name = join(item.parentPath,item.name)
    if (item.isSymbolicLink()) return [relative(dir,name),'link:' + readlinkSync(name)]
    assert.ok(item.isDirectory() || item.isFile())
    return [relative(dir,name),item.isDirectory() ? null : hash(name)]
  }).sort()
}

test('NgModule with Angular animation states, transition events and opacity frames', () => check(false))
test('The original dialog transform cannot silently become a fade', () => check(true))

function check(dialog) {
  const {manifest,lock} = buildProfile(json(join(upstream,'package-lock.json')),[
    '@angular/core','@angular/common','@angular/compiler','@angular/compiler-cli',
    '@angular/platform-browser','@angular/animations','typescript','rxjs','tslib','zone.js',
  ])
  manifest.name = lock.name = lock.packages[''].name = 'animations-test'
  manifest.scripts = {build:'ngc -p tsconfig.json'}
  for (const [name,version] of Object.entries(manifest.dependencies)) {
    if (name.startsWith('@angular/')) assert.equal(version,'21.2.20',name)
    assert.equal(json(join(tools,'node_modules',name,'package.json')).version,version,name)
  }
  const fixture = {
    'angular.json':{projects:{sample:{projectType:'application',architect:{build:{
      options:{browser:'src/main.ts',tsConfig:'tsconfig.json'},
    }}}}},
    'package.json':manifest,
    'package-lock.json':lock,
    'tsconfig.json':{compilerOptions:{target:'ES2022',module:'ESNext',moduleResolution:'bundler',
      rootDir:'.',outDir:'dist',strict:true,types:[],skipLibCheck:true,experimentalDecorators:true},
      files:['src/main.ts'],angularCompilerOptions:{strictTemplates:true}},
    'src/main.ts':[
      'import "zone.js";',
      'import {Component, NgModule, provideZoneChangeDetection, signal} from "@angular/core";',
      'import {BrowserModule, platformBrowser} from "@angular/platform-browser";',
      'import {BrowserAnimationsModule} from "@angular/platform-browser/animations";',
      'import {animate, state, style, transition, trigger, type AnimationEvent} from "@angular/animations";',
      '@Component({standalone:false, selector:"app", templateUrl:"./page.html", styleUrl:"./page.css",',
      '  animations:[trigger("fade", [',
      '    state("dim", style({opacity:0.2})),',
      '    state("bright", style({opacity:1})),',
      '    transition("dim <=> bright", animate("240ms linear"))',
      '  ])]})',
      'class Page {',
      '  level = "dim";',
      '  status = signal("Ready");',
      '  trace: string[] = [];',
      '  starts = 0; dones = 0;',
      '  toggle() { this.level = this.level === "dim" ? "bright" : "dim"; }',
      '  record(event: AnimationEvent) {',
      '    if (event.fromState === "void" || event.toState === "void") return;',
      '    const {triggerName, phaseName, fromState, toState, totalTime} = event;',
      '    this.trace.push([triggerName,phaseName,fromState,toState,totalTime].join(" "));',
      '    if (phaseName === "start") this.starts++;',
      '    if (phaseName === "done") this.dones++;',
      '    this.status.set(toState + " " + totalTime + "ms " + this.starts + " / " + this.dones);',
      '  }',
      '  ngOnDestroy() { console.log("PASS animations destroy " + this.starts + " " + this.dones); }',
      '}',
      '@NgModule({declarations:[Page], imports:[BrowserModule,BrowserAnimationsModule], bootstrap:[Page]})',
      'class AppModule {}',
      'void platformBrowser().bootstrapModule(AppModule, {applicationProviders:[provideZoneChangeDetection()]});',
    ].join('\n'),
    'src/page.html':[
      '<button (click)="toggle()">Toggle</button>',
      '<p class="sample" [@fade]="level" (@fade.start)="record($event)" (@fade.done)="record($event)">Fade</p>',
      '<p>{{status()}}</p>',
    ].join('\n'),
    'src/page.css':'.sample { color: #123456; }',
  }
  assert.doesNotMatch(JSON.stringify(fixture),/angular-nona-compat|nona:|native-platform:|<n-/)
  if (dialog) {
    // Exercise one original trigger in isolation. Never ship its source or bundle.
    const original = readFileSync(join(upstream,'libs/components/src/dialog/animations.ts'))
    const blob = createHash('sha1').update('blob ' + original.length + '\0').update(original).digest('hex')
    assert.equal(blob,'56f0c97127717e86bcc5748dfde5c66c8a11f4ec')
    fixture['src/animations.ts'] = original
    fixture['src/main.ts'] = [
      'import {Component} from "@angular/core";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      'import {provideAnimations} from "@angular/platform-browser/animations";',
      'import {fadeIn} from "./animations";',
      '@Component({selector:"app-root", templateUrl:"./page.html", animations:[fadeIn]})',
      'class Page {}',
      'void bootstrapApplication(Page, {providers:[provideAnimations()]});',
    ].join('\n')
    fixture['src/page.html'] = '<p @fadeIn>Dialog</p>'
    delete fixture['src/page.css']
  }
  const output = join(tools,dialog ? 'dialog-check' : 'animations-native')
  assert.ok(!existsSync(output),'Expected a fresh output directory at ' + output)
  const dir = mkdtempSync(tools + '-animations-test-')
  try {
    mkdirSync(join(dir,'src'))
    for (const [name,data] of Object.entries(fixture)) {
      writeFileSync(join(dir,name),typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data),{flag:'wx'})
    }
    function npm(...args) {
      const options = {cwd:dir,stdio:'inherit'}
      if (process.env.npm_execpath) execFileSync(process.execPath,[process.env.npm_execpath,...args],options)
      else execFileSync('npm',args,options)
    }
    npm('ci','--offline','--ignore-scripts','--no-audit','--no-fund')
    assert.ok(!existsSync(join(dir,'node_modules/angular-nona-compat')))
    npm('run','build','--offline','--ignore-scripts')
    const before = snapshot(dir)
    const build = spawnSync(process.execPath,[cli,dir,basename(output),...elf && !dialog ? ['--elf'] : []],
      {cwd:tools,encoding:'utf8',timeout:elf ? 1000000 : 75000})
    assert.deepEqual(snapshot(dir),before)
    assert.ifError(build.error)
    assert.equal(build.status,0,build.stderr.slice(-2400))
    const proof = json(join(output,'native.json'))
    const inspection = json(join(output,'inspection.json'))
    const aot = hash(join(dir,'dist/src/main.js'))
    assert.equal(inspection.ngcExit,0)
    assert.deepEqual(proof.input,inspection.input)
    assert.equal(proof.input.count,Object.keys(fixture).length)
    assert.equal(hash(join(output,'aot/src/main.js')),aot)
    assert.equal(proof.versions['@angular/animations'],'21.2.20')
    assert.ok(proof.dependencies.includes('node_modules/@angular/animations/fesm2022/browser.mjs'))
    assert.ok(!proof.dependencies.some(d => /node_modules\/(?:electron|@angular\/platform-browser)/.test(d)))
    assert.equal(hash(join(output,'application.js')),proof.jsSha256)
    if (dialog) {
      assert.equal(hash(join(dir,'dist/src/animations.js')),hash(join(output,'aot/src/animations.js')))
      const run = spawnSync(process.execPath,[memory,'dialog'],{cwd:output,encoding:'utf8',timeout:15000})
      assert.ifError(run.error)
      assert.equal(run.status,1)
      assert.match(run.stderr,/Unsupported animation property: transform/)
      assert.deepEqual(snapshot(dir),before)
      console.log('PASS explicit unsupported transform diagnostic')
      return
    }
    assert.equal(proof.versions['zone.js'],manifest.dependencies['zone.js'])
    assert.ok(proof.dependencies.includes('node_modules/zone.js/fesm2015/zone.js'))
    if (elf) assert.equal(hash(join(output,'application')),proof.elf.sha256)
    const runs = []
    for (const mode of ['--close','--close-midway','--reverse']) {
      const run = spawnSync(process.execPath,[memory,'animations',mode],{cwd:output,encoding:'utf8',timeout:15000})
      assert.ifError(run.error)
      assert.equal(run.status,0,run.stderr.slice(-2000))
      const lines = run.stdout.split(/\r?\n/)
      const destroy = lines.filter(line => line.startsWith('PASS animations destroy'))
      assert.deepEqual(destroy,[mode === '--close-midway' ? 'PASS animations destroy 1 0' : 'PASS animations destroy 2 2'])
      const sample = lines.find(line => line.startsWith('ANIMATION '))
      assert.ok(sample)
      runs.push({mode,exit:run.status,destroy,...JSON.parse(sample.slice('ANIMATION '.length))})
      console.log(mode,run.stdout)
    }
    assert.deepEqual(snapshot(dir),before)
    if (keep) {
      const evidence = {versions:proof.versions,input:proof.input,inputLock:hash(join(dir,'package-lock.json')),
        aot,buildExit:build.status,js:proof.jsSha256,elf:proof.elf,runs}
      writeFileSync(join(output,'animations-proof.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
      console.log('Target ' + basename(output))
    }
  } finally {
    rmSync(dir,{recursive:true,force:true})
    if (!keep || dialog) rmSync(output,{recursive:true,force:true})
  }
}
