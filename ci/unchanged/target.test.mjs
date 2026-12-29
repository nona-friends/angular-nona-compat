import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {basename, dirname, join, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'
import {runInNewContext} from 'node:vm'

const tools = resolve(process.argv[2] ?? 'out/desktop-tools')
const client = resolve(process.argv[3] ?? join(tools,'client'))
const cli = process.argv[4] && !process.argv[4].startsWith('--') ? resolve(process.argv[4]) :
  join(tools,'node_modules/angular-nona-compat/workspace-cli.mjs')
const require = createRequire(join(tools,'package.json'))
const elf = process.argv.includes('--elf')
const keep = process.argv.includes('--keep')
const memory = fileURLToPath(new URL('./memory.mjs',import.meta.url))
const plan = fileURLToPath(new URL('./desktop-preload.json',import.meta.url))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function snapshot(dir) {
  return readdirSync(dir,{recursive:true,withFileTypes:true}).map(item => {
    const name = join(item.parentPath,item.name)
    assert.ok(item.isDirectory() || item.isFile())
    return [relative(dir,name),item.isDirectory() ? null : sha(readFileSync(name))]
  }).sort()
}

// Only the pinned pure helper module runs here with a synthetic environment.
// The client entry and Electron preload never execute in the reference test.
function checkLaunch(dir,output) {
  const helper = 'apps/desktop/src/main/platform-utils.main.ts'
  const source = readFileSync(join(dir,helper))
  assert.equal(sha(source),'f22dc5b283d57bc199c4ea43f4a06cb5694f052157046ecf7afccdf35e10e408')
  const ts = require('typescript')
  const reference = ts.transpileModule(source.toString('utf8'),{fileName:helper,compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
  }}).outputText
  const generated = readFileSync(join(output,'platform/out/launch.js'),'utf8')
  const code = generated.replace('export const','const') + '\nlaunchFlags'
  let count = 0
  for (const APPIMAGE of [undefined,'','synthetic']) for (const container of [undefined,'','flatpak'])
    for (const SNAP of [undefined,'','synthetic']) for (const SNAP_NAME of [undefined,'foreign','bitwarden','bitwarden-beta']) {
      const env = Object.fromEntries(Object.entries({APPIMAGE,container,SNAP,SNAP_NAME}).filter(([,v])=>v!==undefined))
      const process = {platform:'linux',env}
      const api = {}
      runInNewContext(reference,{exports:api,process})
      const flags = runInNewContext(code,{process})
      const expected = ['isAppImage','isFlatpak','isSnapStore']
      assert.deepEqual(Object.keys(flags).sort(),expected.map(name=>'ipc.platform.' + name))
      for (const key of expected) assert.equal(flags['ipc.platform.' + key],api[key](),key)
      count++
    }
  assert.equal(count,108)
  console.log('PASS original Linux packaging helpers and native launch module',count)
  return count
}

// Compile the upstream helper and the complete enum barrel in a disposable
// workspace. Only the build tool reads the pinned Electron preload sources.
test('Linux target flags and the original Desktop startup settings helpers', () => {
  const file = 'apps/desktop/src/app/accounts/settings/general/startup-settings.ts'
  const original = readFileSync(join(client,file))
  const blob = createHash('sha1').update('blob ' + original.length + '\0').update(original).digest('hex')
  assert.equal(blob,'e5126f95fb1fb5b839875191d20c53e985ab8584')
  const planBytes = readFileSync(plan)
  const {sources} = JSON.parse(planBytes)
  const enums = Object.keys(sources).filter(name => name.startsWith('libs/common/src/enums/'))
  assert.equal(enums.length,8)
  assert.ok(enums.includes('libs/common/src/enums/index.ts'))
  const clientType = 'libs/client-type/src/index.ts'
  const pinned = {...sources,[file]:sha(original),
    [clientType]:'1b0415097e82099724cb72c4aefbe3f78073f1262d2a8d8a97026c1a6b5e2052'}
  const packages = Object.fromEntries(['@angular/core','@angular/common','@angular/compiler',
    '@angular/compiler-cli','@angular/platform-browser','typescript'].map(name =>
      ['node_modules/' + name,{version:require(name + '/package.json').version}]))
  const fixture = {
    'angular.json': {projects:{target:{projectType:'application',architect:{build:{
      options:{browser:'src/main.ts',tsConfig:'tsconfig.json'},
    }}}}},
    'package.json': {name:'target-test',private:true},
    'package-lock.json': {packages},
    'tsconfig.json': {compilerOptions:{target:'ES2022',module:'ESNext',moduleResolution:'bundler',
      strict:true,types:[],skipLibCheck:true,experimentalDecorators:true,paths:{
        '@bitwarden/common/*':['./libs/common/src/*'],
        '@bitwarden/client-type':['./libs/client-type/src/index.ts'],
      }},files:['src/main.ts','src/globals.d.ts'],angularCompilerOptions:{strictTemplates:true}},
    'src/globals.d.ts': [
      'declare const ipc: {platform: {',
      '  isDev: boolean; isWindowsStore: boolean; isWindowsPortable: boolean; isMacAppStore: boolean;',
      '  isAppImage: boolean; isSnapStore: boolean; isFlatpak: boolean;',
      '  deviceType: import("@bitwarden/common/enums").DeviceType;',
      '  versions: { app(): Promise<string> };',
      '}};',
    ].join('\n'),
    'src/main.ts': [
      'import {Component, signal} from "@angular/core";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      'import {DeviceType} from "@bitwarden/common/enums";',
      'import {showOpenAtLogin, runInBackgroundDescriptionKey} from "../' + file.slice(0,-3) + '";',
      '@Component({selector:"app-root",standalone:true,templateUrl:"./page.html"})',
      'class Page {',
      '  device = ipc.platform.deviceType;',
      '  linux = DeviceType.LinuxDesktop;',
      '  macStore = ipc.platform.isMacAppStore;',
      '  portable = ipc.platform.isWindowsPortable;',
      '  show = showOpenAtLogin();',
      '  packaging() {',
      '    return [ipc.platform.isAppImage, ipc.platform.isSnapStore, ipc.platform.isFlatpak].join("/");',
      '  }',
      '  description = signal("Pending");',
      '  version = signal("Unknown");',
      '  async check() {',
      '    const value = await ipc.platform.versions.app();',
      '    this.version.set(value);',
      '    this.description.set(runInBackgroundDescriptionKey(ipc.platform.deviceType));',
      '  }',
      '  ngOnDestroy() { console.log("PASS target destroyed"); }',
      '}',
      'void bootstrapApplication(Page);',
    ].join('\n'),
    'src/page.html': [
      '<p>Device {{device}} / Linux {{linux}}</p>',
      '<p>Mac App Store {{macStore}} / Windows portable {{portable}}</p>',
      '@if (show) { <button (click)="check()">Check description</button> }',
      '<p>{{description()}}</p>',
      '<p>Release {{version()}}</p>',
      '<p>Package {{packaging()}}</p>',
    ].join('\n'),
  }
  const dir = mkdtempSync(join(tools,'target-test-'))
  const output = elf ? join(tools,'target-native') : dir + '-build'
  const baseline = mkdtempSync(join(tools,'plain-ngc-'))
  try {
    for (const [name,hash] of Object.entries(pinned)) {
      assert.match(name,/^(?:[\w-]+\/)+(?:[\w.-]+\.ts|package\.json)$/)
      const data = readFileSync(join(client,name))
      assert.equal(sha(data),hash,name)
      mkdirSync(dirname(join(dir,name)),{recursive:true})
      writeFileSync(join(dir,name),data,{flag:'wx'})
    }
    mkdirSync(join(dir,'src'))
    for (const [name,data] of Object.entries(fixture)) {
      writeFileSync(join(dir,name),typeof data === 'string' ? data : JSON.stringify(data),{flag:'wx'})
    }
    const before = snapshot(dir)
    const compiler = require.resolve('@angular/compiler-cli/package.json')
    const ngc = resolve(dirname(compiler),JSON.parse(readFileSync(compiler,'utf8')).bin.ngc)
    const plain = spawnSync(process.execPath,[ngc,'-p','tsconfig.json','--rootDir',dir,'--outDir',baseline],
      {cwd:dir,encoding:'utf8',timeout:75000})
    assert.deepEqual(snapshot(dir),before)
    assert.ifError(plain.error)
    assert.equal(plain.status,0,plain.stderr.slice(-2400))
    const build = spawnSync(process.execPath,[cli,dir,basename(output),'--preload-plan',plan,...elf ? ['--elf'] : []],
      {cwd:tools,encoding:'utf8',timeout:elf ? 1000000 : 75000,env:{...process.env,
        APPIMAGE:'build-marker-only',SNAP:'build-marker-only',SNAP_NAME:'build-marker-only',container:'build-marker-only'}})
    assert.deepEqual(snapshot(dir),before)
    assert.ifError(build.error)
    assert.equal(build.status,0,build.stderr.slice(-2400))
    const proof = JSON.parse(readFileSync(join(output,'native.json'),'utf8'))
    const launchCases = checkLaunch(dir,output)
    const originalAot = snapshot(baseline)
    assert.deepEqual(snapshot(join(output,'aot')),originalAot)
    const request = proof.preload.fields['ipc.platform.versions.app']
    assert.equal(request.kind,'appVersion')
    assert.equal(request.value,'2026.12.0')
    assert.equal(request.channel,'appVersion')
    assert.match(readFileSync(join(output,'aot/src/main.js'),'utf8'),/ipc\.platform\.versions\.app\(\)/)
    assert.equal(proof.input.count,Object.keys(fixture).length + Object.keys(pinned).length)
    const emitted = file.slice(0,-3) + '.js'
    const modules = [file,clientType,...enums].map(name => name.slice(0,-3) + '.js')
    assert.deepEqual([...proof.application].sort(),[...modules,'src/main.js'].sort())
    assert.ok(proof.dependencies.every(d => !/node_modules\/(?:electron|zone\.js|@angular\/platform-browser)\//.test(d)))
    assert.match(readFileSync(join(output,'aot',emitted),'utf8'),/ipc\.platform\.isWindowsStore/)
    assert.equal(proof.preload.planSha256,sha(planBytes))
    assert.deepEqual(proof.preload.sources,sources)
    for (const [key,value] of Object.entries({isDev:false,isWindowsStore:false,
      isMacAppStore:false,isWindowsPortable:false,deviceType:8})) {
      assert.equal(proof.preload.fields['ipc.platform.' + key].value,value,key)
    }
    const sites = proof.preloadSites
    const reads = name => sites.filter(site => site.module === name).map(site => site.key).sort()
    assert.equal(sites.length,10)
    assert.doesNotMatch(readFileSync(join(output,'application.js'),'utf8'),/build-marker-only/)
    assert.doesNotMatch(JSON.stringify(proof),/build-marker-only/)
    assert.deepEqual(reads(emitted),['ipc.platform.isDev','ipc.platform.isWindowsStore'])
    assert.deepEqual(reads('src/main.js'),['ipc.platform.deviceType','ipc.platform.deviceType',
      'ipc.platform.isAppImage','ipc.platform.isFlatpak','ipc.platform.isMacAppStore','ipc.platform.isSnapStore',
      'ipc.platform.isWindowsPortable','ipc.platform.versions.app'])
    assert.equal(sha(readFileSync(join(output,'application.js'))),proof.jsSha256)
    if (elf) assert.equal(sha(readFileSync(join(output,'application'))),proof.elf.sha256)
    const exits = []
    for (const mode of ['--close','--destroy']) {
      const run = spawnSync(process.execPath,[memory,'target',mode],{cwd:output,encoding:'utf8',timeout:15000})
      assert.ifError(run.error)
      assert.equal(run.status,0,run.stderr.slice(-1800))
      assert.equal(run.stdout.split(/\r?\n/).filter(s => s === 'PASS target destroyed').length,1)
      console.log(mode,run.stdout)
      exits.push(run.status)
    }
    assert.deepEqual(snapshot(dir),before)
    const evidence = {file,blob,angular:proof.versions['@angular/core'],js:proof.jsSha256,
      elf:proof.elf,memoryExits:exits,sites,request,originalAot,launchCases}
    if (elf || keep) {
      writeFileSync(join(output,'target-proof.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
      console.log('Target ' + basename(output))
    }
  } finally {
    rmSync(baseline,{recursive:true,force:true})
    rmSync(dir,{recursive:true,force:true})
    if (!elf && !keep) rmSync(output,{recursive:true,force:true})
    for (const [name,hash] of Object.entries(pinned)) assert.equal(sha(readFileSync(join(client,name))),hash,name)
  }
})
