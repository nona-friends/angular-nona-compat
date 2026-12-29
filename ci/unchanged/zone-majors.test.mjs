import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync} from 'node:fs'
import {join, relative, resolve} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'

const tools = resolve(process.argv[2])
const elf = process.argv.includes('--elf')
const keep = elf || process.argv.includes('--keep')
const memory = fileURLToPath(new URL('./memory.mjs',import.meta.url))
const json = name => JSON.parse(readFileSync(name,'utf8'))
const hash = name => createHash('sha256').update(readFileSync(name)).digest('hex')
const lock = json(join(tools,'package-lock.json'))
const installed = join(tools,'node_modules/angular-nona-compat')
const cli = join(installed,json(join(installed,'package.json')).bin['angular-nona'])
const core = lock.packages['node_modules/@angular/core'].version
const zone = lock.packages['node_modules/zone.js'].version
const major = Number(core.split('.')[0])
assert.ok(major >= 18 && major <= 22)
assert.equal(json(join(tools,'node_modules/zone.js/package.json')).version,zone)

function snapshot(dir) {
  return readdirSync(dir,{recursive:true,withFileTypes:true}).map(item => {
    const name = join(item.parentPath,item.name)
    if (item.isSymbolicLink()) return [relative(dir,name), 'link:' + readlinkSync(name)]
    assert.ok(item.isDirectory() || item.isFile())
    return [relative(dir,name),item.isFile() ? hash(name) : null]
  }).sort()
}

// Keep the ordinary project's tool versions and integrity pins separate from
// the external compiler. Both projects use the same unmodified Angular template.
function project(name, standalone) {
  const packages = {...lock.packages}
  delete packages['node_modules/angular-nona-compat']
  const dependencies = {...packages[''].dependencies}
  delete dependencies['angular-nona-compat']
  assert.equal(dependencies['zone.js'],zone)
  packages[''] = {...packages[''],name,dependencies}
  const manifest = {...packages[''],private:true,type:'module',scripts:{build:'ngc -p tsconfig.json && node build.mjs'}}
  const options = {browser:'src/main.ts',tsConfig:'tsconfig.json'}
  if (standalone) options.polyfills = ['zone.js']
  const providers = major >= 21 ? ', {' + (standalone ? 'providers' : 'applicationProviders') +
    ':[provideZoneChangeDetection()]}' : ''
  return {
    'package.json':manifest,
    'build.mjs':readFileSync(new URL('./browser.mjs',import.meta.url),'utf8'),
    'package-lock.json':{name,lockfileVersion:3,packages},
    'angular.json':{projects:{sample:{projectType:'application',architect:{build:{options}}}}},
    'tsconfig.json':{compilerOptions:{module:'ESNext',target:'ES2022',strict:true,types:[],rootDir:'.',outDir:'dist',
      moduleResolution:'bundler',experimentalDecorators:true,skipLibCheck:true},
      files:['src/main.ts'],angularCompilerOptions:{strictTemplates:true}},
    'src/main.ts':[
      ...(standalone ? [] : ['import "zone.js";']),
      'import {ChangeDetectionStrategy, Component, NgZone' + (standalone ? '' : ', NgModule') +
        (major >= 21 ? ', provideZoneChangeDetection' : '') + '} from "@angular/core";',
      'import {' + (standalone ? 'bootstrapApplication' : 'BrowserModule, platformBrowser') +
        '} from "@angular/platform-browser";',
      '@Component({standalone:' + standalone + ', selector:"app-root", templateUrl:"./page.html",',
      '  changeDetection:ChangeDetectionStrategy.Default})',
      'class Page {',
      '  count = 0; promises = 0; timers = 0;',
      '  constructor() { NgZone.assertInAngularZone(); }',
      '  increment() {',
      '    NgZone.assertInAngularZone();',
      '    this.count++;',
      '    Promise.resolve().then(() => {',
      '      NgZone.assertInAngularZone();',
      '      this.promises++;',
      '      setTimeout(() => { NgZone.assertInAngularZone(); this.timers++; }, 0);',
      '    });',
      '  }',
      '  ngOnDestroy() { console.log("PASS zone major destroy " + this.count + " " + this.promises + " " + this.timers); }',
      '}',
      ...(standalone ? ['void bootstrapApplication(Page' + providers + ');'] : [
        '@NgModule({imports:[BrowserModule],declarations:[Page],bootstrap:[Page]}) class AppModule {}',
        'void platformBrowser().bootstrapModule(AppModule' + providers + ');',
      ]),
    ].join('\n'),
    'src/page.html':'<button (click)="increment()">Count {{ count }}</button>' +
      '<p>Promise {{ promises }} / Timer {{ timers }}</p>',
  }
}

for (const mode of ['standalone','module']) test('Angular ' + core + ' Zone.js ' + zone + ' ' + mode, () => {
  const name = 'zone-' + mode
  const folder = keep ? name : name + '-' + process.pid
  const output = join(tools,folder)
  assert.ok(!existsSync(output),'Expected a fresh output directory at ' + output)
  const files = project(name,mode === 'standalone')
  assert.doesNotMatch(JSON.stringify(files),/angular-nona-compat|nona:|native-platform:|<n-/)
  const dir = mkdtempSync(tools + '-' + name + '-client-')
  try {
    mkdirSync(join(dir,'src'))
    for (const [path,value] of Object.entries(files)) {
      writeFileSync(join(dir,path),typeof value === 'string' ? value : JSON.stringify(value),{flag:'wx'})
    }
    // All tarballs are already cached by the standard client install. Keep
    // independent node_modules trees and include them in the native check.
    function npm(...args) {
      const options = {cwd:dir,stdio:'inherit'}
      if (process.env.npm_execpath) execFileSync(process.execPath,[process.env.npm_execpath,...args],options)
      else execFileSync('npm',args,options)
    }
    npm('ci','--offline','--ignore-scripts','--no-audit','--no-fund')
    assert.ok(!existsSync(join(dir,'node_modules/angular-nona-compat')))
    const original = snapshot(dir)
    npm('run','build','--offline','--ignore-scripts')
    const inputs = json(join(dir,'dist/inputs.json'))
    assert.ok(inputs.some(p => p.includes('@angular/platform-browser/')))
    assert.ok(inputs.some(p => p.includes('node_modules/zone.js/fesm2015/zone.js')))
    assert.ok(!inputs.some(p => p.includes('angular-nona-compat')))
    const browserSha256 = hash(join(dir,'dist/browser.js'))
    const originalAot = hash(join(dir,'dist/src/main.js'))
    const before = snapshot(dir)
    assert.deepEqual(before.filter(([path]) => path.split(/[\\/]/)[0] !== 'dist'),original)
    const build = spawnSync(process.execPath,[cli,dir,folder,...elf ? ['--elf'] : []],
      {cwd:tools,encoding:'utf8',timeout:elf ? 1000000 : 75000})
    assert.deepEqual(snapshot(dir),before)
    assert.ifError(build.error)
    assert.equal(build.status,0,build.stderr.slice(-2400))
    const inspection = json(join(output,'inspection.json'))
    const native = json(join(output,'native.json'))
    assert.equal(inspection.ngcExit,0)
    assert.equal(hash(join(output,'aot/src/main.js')),originalAot,'Angular AOT entry changed')
    assert.deepEqual(native.input,inspection.input)
    assert.equal(native.input.count,Object.keys(files).length)
    assert.equal(native.entry,'src/main.ts')
    assert.equal(native.versions['@angular/core'],core)
    assert.equal(native.versions['@angular/compiler-cli'],core)
    assert.equal(native.versions['zone.js'],zone)
    assert.deepEqual(native.polyfills,mode === 'standalone' ? ['zone.js'] : [])
    assert.equal(inspection.externalImports.some(d => d.specifier === 'zone.js'),mode === 'module')
    assert.deepEqual([...native.skippedScripts,...native.skippedPolyfills],[])
    assert.ok(native.dependencies.includes('node_modules/zone.js/fesm2015/zone.js'))
    assert.ok(!native.dependencies.some(d => d.includes('node_modules/@angular/platform-browser/')))
    assert.equal(native.timerCalls.length,1)
    assert.equal(native.jsSha256,hash(join(output,'application.js')))
    if (elf) assert.equal(native.elf.sha256,hash(join(output,'application')))
    const run = spawnSync(process.execPath,[memory,'zone-major'],{cwd:output,encoding:'utf8',timeout:15000})
    assert.ifError(run.error)
    assert.equal(run.status,0,run.stderr.slice(-1800))
    const destroy = run.stdout.split(/\r?\n/).filter(line => line.startsWith('PASS zone major destroy'))
    assert.deepEqual(destroy,['PASS zone major destroy 2 2 2'])
    assert.deepEqual(snapshot(dir),before)
    console.log(run.stdout)
    if (keep) writeFileSync(join(output,'zone-proof.json'),JSON.stringify({
      mode,node:process.versions.node,versions:native.versions,input:native.input,originalAot,browserSha256,
      inputLock:hash(join(dir,'package-lock.json')),toolsLock:hash(join(tools,'package-lock.json')),
      buildExit:build.status,memoryExit:run.status,destroy,jsSha256:native.jsSha256,elf:native.elf,
    },null,2)+'\n',{flag:'wx'})
  } finally {
    rmSync(dir,{recursive:true,force:true})
    if (!keep) rmSync(output,{recursive:true,force:true})
  }
})
