import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {basename, join, posix, relative, resolve} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {buildProfile} from './lock.mjs'

const tools = resolve(process.argv[2])
const upstream = resolve(process.argv[3])
const require = createRequire(join(tools,'package.json'))
const cli = join(tools,'node_modules/angular-nona-compat/workspace-cli.mjs')
const elf = process.argv.includes('--elf')
const keep = elf || process.argv.includes('--keep')
const memory = fileURLToPath(new URL('./memory.mjs',import.meta.url))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function snapshot(dir) {
  return readdirSync(dir,{recursive:true,withFileTypes:true}).map(item => {
    const name = join(item.parentPath,item.name)
    if (item.isSymbolicLink()) return [relative(dir,name),'link:' + readlinkSync(name)]
    assert.ok(item.isDirectory() || item.isFile())
    return [relative(dir,name),item.isDirectory() ? null : sha(readFileSync(name))]
  }).sort()
}

// This independent component imports a shared polyfill. It exercises no Desktop route.
test('Angular builtins with the original libs/shared text codec polyfill', () => {
  const file = 'libs/shared/polyfill-node-globals.ts'
  const original = readFileSync(join(upstream,file))
  const blob = createHash('sha1').update('blob ' + original.length + '\0').update(original).digest('hex')
  assert.equal(blob,'5f021875638e1ca5151a9c551717a1dce3fc3ba8')
  // Check the upstream renderer fallback without executing its webpack config.
  const webpack = join(upstream,'apps/desktop/webpack.base.js')
  const config = readFileSync(webpack)
  assert.equal(sha(config),'56245bc4788dabd4d8e79ec6e54d5a66b2c060376477f77f31a9464983dc06cb')
  assert.match(config.toString(),/fallback:\s*\{\s*path: require\.resolve\("path-browserify"\)/)
  const browserPath = require('path-browserify')
  const browserVersion = require('path-browserify/package.json').version
  assert.equal(browserVersion,'1.0.1')
  const paths = ['draft/../note.txt','/home//notes/./today','../a/b/../запись']
  const normalized = paths.map(name => [name,browserPath.normalize(name)])
  for (const [name,result] of normalized) assert.equal(result,posix.normalize(name))
  const {manifest,lock} = buildProfile(JSON.parse(readFileSync(join(upstream,'package-lock.json'),'utf8')),
    ['@angular/core','@angular/common','@angular/compiler','@angular/compiler-cli',
      '@angular/platform-browser','@types/node','typescript','rxjs','tslib'])
  manifest.name = lock.name = lock.packages[''].name = 'builtins-test'
  manifest.scripts = {build:'ngc -p tsconfig.json'}
  assert.equal(manifest.dependencies['@angular/core'],'21.2.20')
  const fixture = {
    'angular.json':{projects:{sample:{projectType:'application',architect:{build:{
      options:{browser:'src/main.ts',tsConfig:'tsconfig.json'},
    }}}}},
    'package.json':manifest,
    'package-lock.json':lock,
    'tsconfig.json':{compilerOptions:{target:'ES2022',module:'ESNext',moduleResolution:'bundler',
      rootDir:'.',outDir:'dist',
      strict:true,types:['node'],skipLibCheck:true,experimentalDecorators:true},files:['src/main.ts'],
      angularCompilerOptions:{strictTemplates:true}},
    'src/main.ts':[
      'import "../libs/shared/polyfill-node-globals";',
      'import {Component, signal} from "@angular/core";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      'import {EventEmitter} from "node:events";',
      'import {EventEmitter as BareEmitter} from "events";',
      'import {PassThrough} from "node:stream";',
      'import {Buffer} from "buffer";',
      'import * as path from "path";',
      'import {TextEncoder, TextDecoder} from "util";',
      'const Url: typeof import("url").URL = require("url").URL;',
      '@Component({standalone:true,selector:"app-root",templateUrl:"./page.html"})',
      'class Page {',
      '  result = signal("Ready");',
      '  deliveries = 0;',
      '  run() {',
      '    if (EventEmitter !== BareEmitter) throw Error("Different EventEmitter constructors");',
      '    const events = new BareEmitter();',
      '    const stream = new PassThrough();',
      '    for (const [raw, expected] of ' + JSON.stringify(normalized) + ') {',
      '      if (path.posix.normalize(raw) !== expected) throw Error("Different POSIX path");',
      '    }',
      '    const name = path.normalize("draft/../note.txt");',
      '    const url = new Url("https://example.invalid/sample");',
      '    events.once("value", (bytes: Buffer) => {',
      '      const text = new TextDecoder().decode(bytes);',
      '      if (bytes.length !== 12 || bytes.toString("utf8") !== text) throw Error("Invalid UTF-8");',
      '      this.result.set([text, name, url.pathname, ++this.deliveries].join(" / "));',
      '    });',
      '    stream.on("data", (bytes: Buffer) => events.emit("value", bytes));',
      '    stream.end(Buffer.from(new TextEncoder().encode("Привет")));',
      '  }',
      '  ngOnDestroy() { console.log("PASS builtins destroy " + this.deliveries); }',
      '}',
      'void bootstrapApplication(Page);',
    ].join('\n'),
    'src/page.html':'<button (click)="run()">Run</button><p>{{result()}}</p>',
  }
  assert.doesNotMatch(JSON.stringify(fixture),/angular-nona-compat|nona:|native-platform:|<n-/)
  const output = join(tools,'builtins-native')
  assert.ok(!existsSync(output),'Expected a fresh output directory at ' + output)
  const dir = mkdtempSync(tools + '-builtins-test-')
  try {
    mkdirSync(join(dir,'src'))
    mkdirSync(join(dir,'libs/shared'),{recursive:true})
    writeFileSync(join(dir,file),original,{flag:'wx'})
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
    const before = snapshot(dir)
    const build = spawnSync(process.execPath,[cli,dir,basename(output),...elf ? ['--elf'] : []],
      {cwd:tools,encoding:'utf8',timeout:elf ? 1000000 : 75000})
    assert.deepEqual(snapshot(dir),before)
    assert.ifError(build.error)
    assert.equal(build.status,0,build.stderr.slice(-2400))
    const proof = JSON.parse(readFileSync(join(output,'native.json'),'utf8'))
    const inspection = JSON.parse(readFileSync(join(output,'inspection.json'),'utf8'))
    assert.equal(inspection.ngcExit,0)
    assert.equal(inspection.nativeLink,'linked')
    assert.equal(inspection.elfBuild,elf ? 'built' : 'not requested')
    assert.deepEqual(proof.input,inspection.input)
    assert.equal(proof.input.count,Object.keys(fixture).length + 1)
    assert.equal(proof.versions['@angular/core'],'21.2.20')
    const shared = 'libs/shared/polyfill-node-globals.js'
    const aot = {}
    for (const name of ['src/main.js',shared]) {
      aot[name] = sha(readFileSync(join(dir,'dist',name)))
      assert.equal(sha(readFileSync(join(output,'aot',name))),aot[name], name)
    }
    assert.ok(proof.application.includes(shared))
    assert.ok(!proof.dependencies.some(d => /node_modules\/(?:electron|zone\.js|@angular\/platform-browser|path-browserify)\//.test(d)))
    const expected = ['node:events','events','node:stream','buffer','path','util','url'].map(specifier =>
      ({module:'src/main.js',specifier,kind:'node',binding:specifier.startsWith('node:') ? specifier : 'node:' + specifier,
        syntax:specifier === 'url' ? 'require-call' : 'import-statement'}))
    expected.push({module:shared,specifier:'util',kind:'node',binding:'node:util',syntax:'import-statement'})
    const bySource = (a,b) => (a.module + a.specifier).localeCompare(b.module + b.specifier)
    assert.deepEqual([...proof.builtins].sort(bySource),expected.sort(bySource))
    assert.deepEqual(inspection.externalImports.filter(d => d.kind === 'node').sort(bySource),expected)
    assert.equal(sha(readFileSync(join(output,'application.js'))),proof.jsSha256)
    if (elf) assert.equal(sha(readFileSync(join(output,'application'))),proof.elf.sha256)
    const exits = []
    for (const mode of ['--close','--destroy']) {
      const run = spawnSync(process.execPath,[memory,'builtins',mode],{cwd:output,encoding:'utf8',timeout:15000})
      assert.ifError(run.error)
      assert.equal(run.status,0,run.stderr.slice(-1800))
      const destroy = run.stdout.split(/\r?\n/).filter(s => s.startsWith('PASS builtins destroy'))
      assert.deepEqual(destroy,['PASS builtins destroy 1'])
      console.log(mode,run.stdout)
      exits.push(run.status)
    }
    assert.deepEqual(snapshot(dir),before)
    if (keep) {
      const evidence = {file,blob,aot,angular:proof.versions['@angular/core'],input:proof.input,
        webpackSha256:sha(config),pathBrowserify:browserVersion,normalized,js:proof.jsSha256,
        elf:proof.elf,memoryExits:exits,builtins:proof.builtins}
      writeFileSync(join(output,'builtins-proof.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
      console.log('Target ' + basename(output))
    }
  } finally {
    rmSync(dir,{recursive:true,force:true})
    if (!keep) rmSync(output,{recursive:true,force:true})
    assert.equal(sha(readFileSync(join(upstream,file))),sha(original))
    assert.equal(sha(readFileSync(webpack)),sha(config))
  }
})

test('the installed CLI stops before writing a bundle that would need a runtime loader', () => {
  const dir = mkdtempSync(tools + '-loader-check-')
  const outputs = []
  try {
    const versions = Object.fromEntries(['@angular/core','@angular/common','@angular/compiler',
      '@angular/compiler-cli','@angular/platform-browser','typescript'].map(name =>
      ['node_modules/' + name,{version:require(name + '/package.json').version}]))
    for (const [label,body,messages] of [
      ['unsupported', 'import "node:fs"; void import("node:events");',
        [/main\.js: node:fs \(import-statement\)/, /main\.js: node:events \(dynamic-import\)/]],
      ['indirect', 'const load = require; load("path");',
        [/main\.js:\d+:\d+: unsupported runtime loader require/]],
    ]) {
      const root = join(dir,label)
      mkdirSync(root)
      writeFileSync(join(root,'package.json'),JSON.stringify({name:label,private:true}))
      writeFileSync(join(root,'package-lock.json'),JSON.stringify({packages:versions}))
      writeFileSync(join(root,'tsconfig.json'),JSON.stringify({compilerOptions:{
        target:'ES2022',module:'ESNext',moduleResolution:'bundler',types:['node'],skipLibCheck:true,
      },files:['main.ts']}))
      writeFileSync(join(root,'main.ts'),body)
      const before = snapshot(root)
      const output = join(tools,basename(dir) + '-' + label)
      assert.ok(!existsSync(output))
      outputs.push(output)
      const result = spawnSync(process.execPath,[cli,root,basename(output),'--entry','main.ts'],
        {cwd:tools,encoding:'utf8',timeout:60000})
      assert.ifError(result.error)
      assert.equal(result.status,label === 'unsupported' ? 2 : 1,result.stderr.slice(-1200))
      assert.equal(existsSync(join(output,'requirements.json')),label === 'unsupported')
      const inspection = JSON.parse(readFileSync(join(output,'inspection.json'),'utf8'))
      assert.equal(inspection.nativeLink,label === 'unsupported' ? 'blocked' : 'failed')
      assert.equal(inspection.elfBuild,'not requested')
      for (const pattern of messages) assert.match(result.stderr,pattern)
      assert.ok(!existsSync(join(output,'application.js')))
      assert.deepEqual(snapshot(root),before)
    }
  } finally {
    for (const output of outputs) rmSync(output,{recursive:true,force:true})
    rmSync(dir,{recursive:true,force:true})
  }
})
