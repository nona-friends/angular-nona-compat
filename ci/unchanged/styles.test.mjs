import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {basename, join, resolve} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {test} from 'node:test'

const tools = resolve(process.argv[2] ?? 'out/desktop-tools')
const cli = process.argv[3] ? resolve(process.argv[3]) : join(tools, 'node_modules/angular-nona-compat/workspace-cli.mjs')
const memory = fileURLToPath(new URL('./memory.mjs', import.meta.url))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const require = createRequire(join(tools,'package.json'))
const {entryStyles, prepareStyles} = await import(new URL('./workspace/styles.mjs',pathToFileURL(cli)))

test('entry analysis leaves value imports, conditions and local functions alone', () => {
  const babel = require('@babel/core')
  const code = [
    'import theme from "./theme.css";',
    'const external = require("./bound.scss");',
    'if (enabled) require("./conditional.scss");',
    'function later() { require("./later.css"); }',
    'console.log("require(\'./text.css\')");',
  ].join('\n')
  assert.deepEqual(entryStyles(babel,code,'main.js'), {linked:code,imports:[]})
  const local = 'function require(x) { return x } require("./local.scss");'
  assert.equal(entryStyles(babel,local,'main.js').linked,local)
  assert.throws(() => entryStyles(babel,'import "outside.css";','main.js'),/relative stylesheet/)
})

test('reject changed config before execution, missing styles, unchecked content and unsupported usage', async () => {
  const dir = mkdtempSync(join(tools,'css-failure-'))
  const source = join(dir,'source')
  const planFile = join(dir,'plan.json')
  const input = {graphInput:{source,tools,require,aot:dir,emitted:'main.js'},
    output:dir,options:{styles:[]},report:{externalImports:[]}}
  try {
    mkdirSync(source)
    const code = 'throw Error("config was executed")'
    writeFileSync(join(source,'postcss.js'),code)
    writeFileSync(join(source,'tw.js'),'module.exports={}')
    writeFileSync(planFile,JSON.stringify({postcss:'postcss.js',tailwind:'tw.js',
      configs:{'postcss.js':hash(code),'tw.js':hash('wrong')}}))
    await assert.rejects(prepareStyles({...input,planFile}),/hash mismatch: tw.js/)
    assert.deepEqual(readdirSync(dir).sort(),['plan.json','source'])
    const files = name => prepareStyles({...input,options:{styles:[name]}})
    await assert.rejects(files('../outside.scss'),/Expected local style input/)
    await assert.rejects(files('missing.css'),/ENOENT/)
    writeFileSync(join(source,'entry.css'),'@config "./postcss.js";')
    await assert.rejects(files('entry.css'),/CSS @config/)
    const sass = JSON.parse(readFileSync(join(tools,'node_modules/sass/package.json'))).version
    writeFileSync(join(source,'package-lock.json'),JSON.stringify({packages:{'node_modules/sass':{version:sass}}}))
    for (const name of ['entry.css','entry.scss']) {
      writeFileSync(join(source,name),'.example { @apply p-4; }')
      await assert.rejects(files(name),/Unresolved Tailwind directive/)
    }
    writeFileSync(planFile,JSON.stringify({dependencies:['postcss-nested']}))
    await assert.rejects(prepareStyles({...input,planFile}),/Missing locked style tool: postcss-nested/)
    writeFileSync(join(dir,'main.js'),'export const sheet = require("./entry.css");')
    await assert.rejects(prepareStyles({...input,report:{externalImports:[
      {module:'main.js',kind:'stylesheet',specifier:'./entry.css'},
    ]}}),/unsupported stylesheet use/)
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
})

test('external toolchain compiles main imports with the reviewed Sass and PostCSS inputs', () => {
  const dir = mkdtempSync(join(tools, 'css-test-'))
  const client = join(dir, 'client')
  const plans = {
    'postcss.config.js': 'module.exports={plugins:[require("postcss-import"),require("postcss-nested"),require("tailwindcss"),require("autoprefixer")]}',
    'tailwind.config.js': 'const path=require("node:path");module.exports={prefix:"ui-",content:[path.resolve(__dirname,"src/**/*.html")],corePlugins:{preflight:false}}',
  }
  const config = {
    ...plans,
    'angular.json': {projects: {sample: {projectType: 'application', architect: {
      build: {options: {main: 'src/main.ts', tsConfig: 'tsconfig.json', styles: ['base.css'],
        stylePreprocessorOptions:{includePaths:['design']}}},
    }}}},
    'package.json': {name: 'sample', private: true},
    'package-lock.json': {packages: Object.fromEntries(['typescript', '@angular/core',
      '@angular/compiler', '@angular/compiler-cli', 'sass', 'postcss', 'tailwindcss',
      'postcss-import', 'postcss-nested', 'autoprefixer'].map(dep => ['node_modules/' + dep,
      {version: JSON.parse(readFileSync(join(tools, 'node_modules', dep, 'package.json'))).version}]))},
    'tsconfig.json': {compilerOptions: {module: 'ESNext', target: 'ES2022', strict: true, types: [],
      moduleResolution: 'bundler', experimentalDecorators: true, skipLibCheck: true},
      files: ['src/main.ts'], angularCompilerOptions: {strictTemplates: true}},
    'src/main.ts': [
      'import {Component} from "@angular/core";',
      'import {bootstrapApplication} from "@angular/platform-browser";',
      'declare function require(path:string): unknown;',
      'require("./page.scss");',
      'import "./utilities.css";',
      '@Component({selector:"app-root", templateUrl:"./page.html"})',
      'class Page {}',
      'void bootstrapApplication(Page);',
    ].join('\n'),
    'base.css': 'h1 { color: #ff0000; }',
    'src/page.html': '<section class="ui-flex ui-p-4"><h1>Пример</h1></section>',
    'design/_variables.scss': '$ink: #2468ab;',
    'src/page.scss': '@use "variables"; h1 { color: variables.$ink; }',
    'src/utilities.css': '@import "./theme.css"; @tailwind utilities;',
    'src/theme.css': 'section { & h1 { font-size: 27px; } }',
  }
  const plan = join(dir, 'style-plan.json')
  const out = dir + '-build'
  const snapshot = () => readdirSync(client, {recursive:true, withFileTypes:true})
    .filter(item => item.isFile()).map(item => join(item.parentPath, item.name))
    .sort().map(file => [file, hash(readFileSync(file))])
  try {
    mkdirSync(join(client,'src'), {recursive:true})
    mkdirSync(join(client,'design'))
    for (const [key, value] of Object.entries(config)) {
      writeFileSync(join(client,key), typeof value === 'string' ? value : JSON.stringify(value))
    }
    writeFileSync(plan,JSON.stringify({postcss:'postcss.config.js',tailwind:'tailwind.config.js',
      dependencies:['postcss','postcss-nested','autoprefixer'],
      configs:Object.fromEntries(Object.entries(plans).map(([file,code])=>[file,hash(code)]))}))
    const before = snapshot()
    const build = spawnSync(process.execPath, [cli, client, basename(out), '--style-plan', plan],
      {cwd:tools, encoding:'utf8', timeout:60000})
    assert.equal(build.status,0,build.stderr.slice(-1500))
    assert.deepEqual(snapshot(),before)
    assert.equal(existsSync(join(out,'source')),false)
    const proof = JSON.parse(readFileSync(join(out,'styles.json')))
    // Static imports are evaluated before the entry's require calls.
    assert.deepEqual(proof.entries.map(e=>e.name),['base.css','src/utilities.css','src/page.scss'])
    assert.equal(proof.sources['design/_variables.scss'],hash(config['design/_variables.scss']))
    assert.equal(proof.sources['src/theme.css'],hash(config['src/theme.css']))
    assert.equal(proof.imports.length,2)
    for (const name of ['sass','postcss','postcss-import','postcss-nested','tailwindcss','autoprefixer']) {
      assert.equal(proof.versions[name],config['package-lock.json'].packages['node_modules/'+name].version)
    }
    assert.deepEqual(proof.entries[1].pipeline,['postcss-import','postcss-nested','tailwindcss','autoprefixer'])
    assert.deepEqual(proof.entries[2].pipeline,['sass'])
    const emitted = readFileSync(join(out,'aot/src/main.js'),'utf8')
    assert.match(emitted,/require\("\.\/page\.scss"\)/)
    assert.match(emitted,/import "\.\/utilities\.css"/)
    const native = JSON.parse(readFileSync(join(out,'native.json')))
    assert.deepEqual(native.styles,proof.entries.map(({name,sha256})=>({name,sha256})))
    assert.ok(native.dependencies.every(path=>!path.match(/node_modules\/(?:sass|tailwindcss|postcss)\//)))
    const run = spawnSync(process.execPath, [memory, 'styles'], {cwd:out, encoding:'utf8', timeout:15000})
    assert.equal(run.status,0,run.stderr.slice(-1600))
    console.log(run.stdout)
    assert.deepEqual(snapshot(),before)
  } finally {
    rmSync(out,{recursive:true,force:true})
    rmSync(dir,{recursive:true,force:true})
  }
})
