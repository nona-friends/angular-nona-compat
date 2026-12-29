import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join,resolve} from 'node:path'
import {test} from 'node:test'
import {readPreload} from '../../workspace/preload.mjs'
import {hostReferences} from '../../aot-graph.mjs'
import {files,planFor} from './preload-fixture.mjs'

const tools = resolve(process.argv[2] ?? 'out/desktop-tools')
const babel = createRequire(join(tools,'package.json'))('@babel/core')
const ts = createRequire(join(tools,'package.json'))('typescript')

function inspect(sources = files, plan = planFor(sources), options = {}) {
  const dir = mkdtempSync(join(tools,'preload-'))
  try {
    mkdirSync(join(dir,'src'))
    for (const [name,code] of Object.entries(sources)) writeFileSync(join(dir,name),code)
    const path = join(dir,'review.json')
    writeFileSync(path,JSON.stringify(plan))
    return readPreload(babel,dir,path,{ts, options:{moduleResolution:ts.ModuleResolutionKind.Bundler,
      ...(options.paths ? {baseUrl:dir} : {}),...options}})
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
}

test('follow renamed imports through a preload without loading Electron or executing code', () => {
  for (const mode of ['release','preview']) {
    const plan = inspect(files,planFor(files,mode))
    const field = plan.fields['shell.flags.preview']
    assert.equal(field.module,'src/build.ts')
    assert.equal(field.name,'isPreview')
    assert.equal(field.value,mode === 'preview')
    const js = 'const local = shell => shell.flags.preview;\nif (!(shell).flags.preview) report();'
    const out = hostReferences(babel,js,'a.js',{},plan)
    assert.equal(out.globals.length,1)
    assert.equal(out.globals[0].adapter,'preload')
    assert.equal(out.globals[0].line,2)
    assert.equal(out.code,'const local = shell => shell.flags.preview;\nif (!(' + field.value + ')) report();')
    assert.deepEqual(hostReferences(babel,out.code,'a.js',{},plan).globals,[])
  }
})

function versionPlan(changes = {}) {
  const sources = {...files,
    'src/flags.ts':'import {ipcRenderer as client} from "electron";' +
      'export default {info: {release: (): Promise<string> => client.invoke("release-number")}};',
    'src/main.ts':'import {app as application, ipcMain as server} from "electron";' +
      'server.handle("release-number", () => { return application.getVersion(); });',
    'src/package.json':JSON.stringify({version:'3.7.5-rc.1+42'}),
    ...changes,
  }
  const field = 'shell.flags.info.release'
  delete sources['src/build.ts']
  const plan = {...planFor(sources),fields:[field],defines:{},
    appVersion:{field,handler:'src/main.ts',manifest:'src/package.json'}}
  return {sources,plan}
}

test('link a reviewed application version request to the packaged manifest as a Promise', async () => {
  const {sources,plan} = versionPlan()
  const profile = inspect(sources,plan)
  const {field} = plan.appVersion
  const request = profile.fields[field]
  assert.equal(request.kind,'appVersion')
  assert.equal(request.channel,'release-number')
  assert.equal(request.value,'3.7.5-rc.1+42')
  const linked = hostReferences(babel,'const key = '+field+'();','info.js',{},profile)
  assert.equal(linked.globals[0].adapter,'preload')
  assert.equal(linked.code,'const key = (Promise.resolve("3.7.5-rc.1+42"));')
  assert.deepEqual(hostReferences(babel,linked.code,'info.js',undefined,profile).globals,[])
  const {runInNewContext} = await import('node:vm')
  const result = runInNewContext(linked.code+' key;', {Promise})
  assert.ok(result instanceof Promise)
  assert.equal(await result,request.value)
  const alternate = {...sources,'src/mock.ts':'export const app = {getVersion: () => "overridden"}'}
  assert.throws(()=>inspect(alternate,plan,{paths:{electron:['src/mock.ts']}}),/TypeScript selected/)
  for (const assign of ['shell = replacement;', '[shell] = items;', 'for (shell of items) {}']) {
    const out = hostReferences(babel,assign+field+'();','info.js',{},profile)
    assert.deepEqual(out.globals.map(s=>[s.key,s.adapter]),[['shell',undefined],[field,'preload']])
    const local = 'function f(shell) { '+assign+field+'(); }'
    assert.deepEqual(hostReferences(babel,local,'local.js',{},profile).globals,[])
  }
  for (const js of [field, field+'(42)', field+'?.()', field+'.call(null)', 'new '+field+'()',
    'const Promise = {}; '+field+'()', 'shell.flags["info"].release()', field+' = fn',
    'const fn = '+field+';', 'shell.flags.info.other()', 'shell?.flags.info.release()']) {
    const out = hostReferences(babel,js,'info.js',{},profile)
    assert.equal(out.code,js)
    assert.equal(out.globals.length,1,js)
    assert.equal(out.globals[0].adapter,undefined,js)
  }
})

test('require pinned inputs and an unambiguous, side-effect-free version channel', () => {
  const {sources,plan} = versionPlan()
  const main = sources['src/main.ts']
  const flags = sources['src/flags.ts']
  for (const name of ['src/package.json','src/main.ts','src/flags.ts']) {
    assert.throws(()=>inspect({...sources,[name]:sources[name]+' '},plan),/hash mismatch/)
  }
  for (const appVersion of [null,{}, {...plan.appVersion,field:'shell.flags.missing'},
    {...plan.appVersion,manifest:'../package.json'}, {...plan.appVersion,value:'3.7.5'}]) {
    assert.throws(()=>inspect(sources,{...plan,appVersion}),/Preload plan:/)
  }
  for (const [name,variants] of [
    ['src/package.json',['{}','{"version":10}','{"version":""}']],
    ['src/main.ts',[
      main.replace('release-number','other'),main.replace('getVersion','getName'),
      main.replace('return ','sideEffect(); return '),main.replace('application.getVersion()','"3.7.5"'),
      main.replace('server.handle','if (enabled) server.handle'),
      main.replace('server.handle','server.on'),main.replace('electron','./electron'),
      main.replace('app as','type app as'),main.replace('() =>','(application) =>'),
      main.replace('server.handle','function init(server) { server.handle')+'}',
      main+'server.handle("release-number", () => "duplicate");',
      main+'server.removeHandler("release-number");',main+'application.setVersion("different");',
      main+'application.getVersion = fake;',main+'const alias = server;',
      main+'import {default as ns} from "electron"; ns.app.setVersion("9.0.0");',
      main+'import * as e from "electron"; e.ipcMain.removeHandler("release-number");',
      main+'import e from "electron"; e.app.setVersion("9.0.0");',
      main+'import {ipcMain as other} from "electron/main"; other.removeHandler("release-number");',
      main+'import {"ipcMain" as other} from "electron"; other.removeHandler("release-number");',
      main+'require("electron").app.setVersion("9.0.0");',
      main+'import("electron").then(e => e.ipcMain.removeHandler("release-number"));',
      main.replace('server.handle','class Host {constructor() {if (disabled) return; server.handle')+'}}',
    ]],
    ['src/flags.ts',[
      flags.replace('invoke','send'),flags.replace('electron','./local'),
      flags.replace('():','(id):'),flags.replace('"release-number"','channel'),
      flags.replace('"release-number"','"release-number", "extra"'),
      flags.replace('client.invoke','(sideEffect(),client).invoke'),
      flags+'client.invoke = replacement;',flags+'const ref = client;',
      flags+'import e from "electron"; e.ipcRenderer.invoke = fake;',
    ]],
  ]) for (const value of variants) {
    const reason = versionPlan({[name]:value})
    assert.throws(()=>inspect(reason.sources,reason.plan),/Preload plan:/,value)
  }
})

test('live imports must have no local writes', () => {
  for (const write of ['preview = other;', '({preview} = other);', 'for (preview of values) {}']) {
    const changed = {...files, 'src/flags.ts':files['src/flags.ts'] + write}
    assert.throws(() => inspect(changed),/expected static value import/)
  }
})

function targetPlan(build, extras = {}) {
  const sources = {...files,'src/build.ts':build,...extras}
  return {sources, plan:{...planFor(sources),defines:{},target:'linux-x64'}}
}

function launchPlan(code, names = ['BUNDLE','BUNDLE_NAME']) {
  const {sources,plan} = targetPlan(code)
  plan.launch = {'shell.flags.preview':names}
  return {sources,plan}
}

const packaged = [
  'function linux(){return process.platform === "linux"}',
  'export const names=["release","beta"];',
  'export function isPreview(){return linux() && process.env.BUNDLE != null &&',
  '  names.includes(process.env.BUNDLE_NAME ?? "")}',
].join('\n')

test('compile public packaging predicates without sampling the build environment', async () => {
  const {runInNewContext} = await import('node:vm')
  const {launchModule} = await import('../../workspace/target.mjs')
  const key = 'shell.flags.preview'
  const read = (code, keys, env) => {
    const {sources,plan} = launchPlan(code, keys)
    const profile = inspect(sources,plan)
    const field = profile.fields[key]
    assert.equal(field.kind,'launch')
    assert.ok(!Object.hasOwn(field,'value'))
    const linked = hostReferences(babel,'function f(process){ return shell.flags.preview }','case.js',
      {launch:'./launch.js'},profile)
    assert.equal(linked.globals[0].adapter,'preload')
    assert.match(linked.code,/import \{ launchFlags as \w+ \} from "\.\/launch.js"/)
    assert.doesNotMatch(linked.code,/process\.env/)
    const output = launchModule(profile,[...linked.globals,...linked.globals])
    const accesses = []
    const process = {env:new Proxy(env,{
      get(obj,name){ accesses.push(name);return obj[name] },
      has(obj,name){ accesses.push(name);return name in obj },
      ownKeys(){ throw Error('unexpected enumeration') },
    })}
    const record = runInNewContext(output.replace('export const','const') + '\nlaunchFlags',{process})
    assert.deepEqual(Object.keys(record),[key])
    return [record[key],accesses]
  }
  assert.deepEqual(read(packaged,undefined,{BUNDLE_NAME:'beta'}),[false,['BUNDLE']])
  for(const [value,expected] of [['release',true],['beta',true],['foreign',false],['',false],[undefined,false]]) {
    const env = {BUNDLE:'',BUNDLE_NAME:value}
    assert.deepEqual(read(packaged,undefined,env),[expected,['BUNDLE','BUNDLE_NAME']])
  }
  const presence = 'export function isPreview(){return process.platform==="linux" && "IMAGE" in process.env}'
  assert.deepEqual(read(presence,['IMAGE'],{}),[false,['IMAGE']])
  assert.deepEqual(read(presence,['IMAGE'],{IMAGE:''}),[true,['IMAGE']])
})

test('deny unreviewed, ambiguous or mutable launch predicates', () => {
  for (const code of [
    packaged.replace('BUNDLE != null','OTHER != null'),
    packaged.replace('process.env.BUNDLE != null','process.env.BUNDLE'),
    packaged.replace('BUNDLE != null','BUNDLE === "test"'),
    packaged.replace('linux() &&','linux() ||'),
    packaged.replace('linux() &&',''),
    packaged.replace('"linux"','"win32"'),
    packaged.replace('BUNDLE != null','BUNDLE != null && custom()'),
    packaged.replace('process.env.BUNDLE_NAME','process.env[dynamic]'),
    packaged.replace('?? ""','?? "beta"'),
    packaged.replace('["release","beta"]','["release",read()]'),
    packaged.replace('const names','let names'),
    packaged+'; names.push("other");',
    packaged+'; const extra = names;',
    packaged.replace('names.includes','names.some'),
  ]) {
    const {sources,plan} = launchPlan(code)
    assert.throws(()=>inspect(sources,plan),/Preload plan:/,code)
  }
  const {sources,plan} = launchPlan(packaged)
  for (const launch of [null,{}, [], {'shell.unknown':['BUNDLE']},
    ...[[],['BUNDLE'],['BUNDLE','BUNDLE_NAME','OTHER'],['BUNDLE','BUNDLE_NAME','BUNDLE'],['BUNDLE',42]]
      .map(names=>({'shell.flags.preview':names}))]) {
    assert.throws(()=>inspect(sources,{...plan,launch}),/Preload plan:/)
  }
  assert.throws(()=>inspect(sources,{...plan,target:undefined}),/Preload plan:/)
  assert.throws(()=>inspect(sources,{...plan,launch:undefined}),/Preload plan:/)
})

test('do not ignore changes to launch variables or escaped environment references', () => {
  for (const change of ['process.env.BUNDLE = "on"', 'process.env["BUNDLE"]++', 'delete process.env.BUNDLE',
    '({state:process.env.BUNDLE} = data)', 'for(process.env.BUNDLE of items) {}',
    'Object.assign(process.env, data)', 'const alias=process.env; alias.BUNDLE = "on"']) {
    const {sources,plan} = launchPlan('function prepare(){' + change + '} prepare();\n' + packaged)
    assert.throws(()=>inspect(sources,plan),/Preload plan:/,change)
  }
})

test('another reviewed module cannot import or re-export the runtime selector list', () => {
  const {sources,plan} = launchPlan(packaged)
  for (const extra of [
    'import {names as values} from "./build"; values.push("foreign");',
    'import * as build from "./build.js"; build.names.pop();',
    'export * from "./build";',
    'export {names as options} from "./build";',
  ]) {
    const changed = {...sources,'src/flags.ts':extra + sources['src/flags.ts']}
    const error = extra.startsWith('import *') ? /additional use of imported export/ : /packaging list/
    assert.throws(()=>inspect(changed,{...plan,sources:planFor(changed).sources}),error,extra)
  }
})

test('a reviewed source must be the same file TypeScript selects', () => {
  const sources = {...files,'src/build.linux.ts':'export function isPreview(){return BUILD_KIND === "release"}'}
  assert.equal(inspect(sources,planFor(files)).fields['shell.flags.preview'].value,true)
  assert.throws(()=>inspect(sources,planFor(files),{moduleSuffixes:['.linux','']}),/TypeScript selected/)
})

test('target guards use the requested OS without evaluating other branches or build-host environment', () => {
  const helper = 'function foreign(){return process.platform === "darwin"}\n'
  for (const [body, expected] of [
    ['return process.platform === "linux"',true],
    ['return process.platform !== "linux"',false],
    ['return foreign() && process.env.BUILD_KIND != null',false],
    ['const wrong = foreign(); let enabled = process.windowsStore; ' +
      'if(wrong && !enabled){ enabled = true; } return wrong && enabled === true',false],
  ]) {
    const {sources,plan} = targetPlan(helper + 'export function isPreview(){' + body + '}')
    const result = inspect(sources,plan)
    assert.equal(result.target,'linux-x64')
    const flag = result.fields['shell.flags.preview']
    assert.equal(flag.value,expected)
    assert.equal(flag.target,result.target)
    assert.equal(flag.module,'src/build.ts')
    assert.throws(()=>inspect(sources,{...plan,target:'win32-x64'}),/Preload plan:/)
    assert.throws(()=>inspect(sources,{...plan,target:undefined}),/Preload plan:/)
  }
})

test('reject reachable unknowns, shadowing, recursion and side effects in target flags', () => {
  for (const build of [
    'const process = {platform:"darwin"}; export function isPreview(){return process.platform==="linux"}',
    'Object.defineProperty(process,"platform",{value:"darwin"}); export function isPreview(){return process.platform==="linux"}',
    'globalThis.process.platform="darwin"; export function isPreview(){return process.platform==="linux"}',
    'const init=()=>{process.platform="darwin"}; init(); export function isPreview(){return process.platform==="linux"}',
    'const p=process; export function isPreview(){return process.platform==="linux"}',
    'export function isPreview(){const process = globalThis; return process.platform==="linux"}',
    'export function isPreview(){return process.env.BUILD_KIND === "test"}',
    'export function isPreview(){return process.platform==="linux" && process.env.TEST != null}',
    'export function isPreview(){return process.platform==="win32" || process.windowsStore}',
    'export function isPreview(){let state=process.windowsStore; return state}',
    'export function isPreview(){let state=process.windowsStore; return process.platform==="linux" && state}',
    'export function isPreview(){return isPreview()}',
    'export function isPreview(){return check()} function check(){return isPreview()}',
    'export function isPreview(){callService();return process.platform === "linux"}',
    'export function isPreview(){const on=process.platform==="linux"; if(on){return true} return false}',
    'export function isPreview(){const on=process.platform==="linux"; return false}',
    'export function isPreview(){return process["platform"]==="linux"}',
    'export function isPreview(){return process.platform==="linux"} isPreview = other',
  ]) {
    const {sources,plan} = targetPlan(build)
    assert.throws(()=>inspect(sources,plan),/Preload plan:/,build)
  }
})

test('a platform switch resolves a reviewed numeric enum through aliases and re-exports', () => {
  function fixture(code, extra = {}) {
    return targetPlan('import {Mode as Platform} from "./barrel"; ' +
      'export function isPreview(){switch(process.platform){' + code + '}}', {
      'src/barrel.ts':'export * from "./modes";',
      'src/modes.ts':'export enum Mode {Mobile=17, Desktop=94}', ...extra,
    })
  }
  const code = 'case "win32":return Platform.Mobile; default:return Platform.Desktop;'
  const {sources,plan} = fixture(code)
  const out = inspect(sources,plan)
  const field = out.fields['shell.flags.preview']
  assert.equal(field.value,94)
  assert.equal(field.enumModule,'src/modes.ts')
  assert.equal(field.member,'Desktop')
  assert.equal(hostReferences(babel,'read(shell.flags.preview)','src/a.js',{},out).code,'read((94))')
  const alternate = fixture(code.replace('"win32"','"linux"'))
  assert.equal(inspect(alternate.sources,alternate.plan).fields['shell.flags.preview'].value,17)
  const reassigned = {...sources,'src/build.ts':sources['src/build.ts'] + 'Platform = other;'}
  assert.throws(()=>inspect(reassigned,{...planFor(reassigned),target:'linux-x64',defines:{}}),/expected one imported enum/)
  const other = {...sources,'src/flags.ts': 'import {Mode as Other} from "./modes"; ' +
    'Object.assign(Other,{Desktop:77});' + sources['src/flags.ts']}
  assert.throws(()=>inspect(other,{...planFor(other),target:'linux-x64',defines:{}}),/additional import/)
  for (const extra of [
    'import {Mode as Other} from "./barrel";',
    'import {Mode as Other} from "./modes";',
    'import * as M from "./barrel"; const Other=M.Mode;',
    'import * as M from "./modes"; const Other=M.Mode;',
  ]) {
    const changed = targetPlan(extra + 'Object.assign(Other,{Desktop:77});' + sources['src/build.ts'],
      {'src/barrel.ts':sources['src/barrel.ts'],'src/modes.ts':sources['src/modes.ts']})
    assert.throws(()=>inspect(changed.sources,changed.plan),/Preload plan:/)
  }
  assert.throws(()=>inspect({...sources,'src/modes.ts':sources['src/modes.ts']+' '},plan),/hash mismatch/)
  for (const broken of [
    fixture('case "win32": return Platform.Mobile;'),
    fixture('case callService(): return Platform.Mobile; default:return Platform.Desktop;'),
    fixture('case "linux": default: return Platform.Mobile;'),
    fixture('default: return Platform[read()];'),
    fixture('default: return Platform.Other;'),
    fixture(code,{'src/modes.ts':'export enum Mode {Mobile=1, Desktop=other()}'}),
    fixture(code,{'src/modes.ts':'export enum Mode {Mobile=1, Desktop=2} Mode.Desktop = 3;'}),
    fixture(code,{'src/barrel.ts':'export * from "./barrel";'}),
    fixture(code,{'src/barrel.ts':'import {Mode} from "./modes"; Object.assign(Mode,{Desktop:77}); export * from "./modes";'}),
    fixture(code,{'src/barrel.ts':'export * from "./modes"; export * from "./second";',
      'src/second.ts':'import {Mode} from "./modes"; Mode.Desktop=77;'}),
    fixture(code,{'src/barrel.ts':'export * from "./modes"; export * from "./second";',
      'src/second.ts':'export {Other} from "./third";',
      'src/third.ts':'import {Mode} from "./modes"; Mode.Desktop=77;export const Other = 0;'}),
    fixture(code,{'src/barrel.ts':'export * from "./modes"; export * from "./second";',
      'src/second.ts':'export enum Mode {Mobile=4, Desktop=5}'}),
  ]) assert.throws(()=>inspect(broken.sources,broken.plan),/Preload plan:/)
})

test('unsupported IPC operations remain unresolved in the original code', () => {
  const plan = inspect()
  for (const js of ['shell.other()', 'const api = shell;', 'shell.flags?.preview', 'shell["flags"].preview',
    'shell.flags.preview = true', 'shell.flags.preview++', 'delete shell.flags.preview',
    'shell.flags.preview.call(null)', 'const {preview} = shell.flags;', 'globalThis.shell.flags.preview',
    'shell.flags.preview()', 'new shell.flags.preview()', 'for (shell.flags.preview of xs) {}']) {
    const out = hostReferences(babel,js,'a.js',{},plan)
    assert.equal(out.code,js)
    assert.equal(out.globals.length,1,js)
    assert.equal(out.globals[0].adapter,undefined,js)
  }
})

test('refuse changed or missing sources and uncertain bindings', () => {
  const alter = (key,text) => ({...files,['src/'+key+'.ts']:text})
  const changed = alter('build',files['src/build.ts']+' ')
  assert.throws(() => inspect(changed,planFor(files)),/hash mismatch/)
  const missing = planFor(files)
  delete missing.sources['src/build.ts']
  assert.throws(() => inspect(files,missing),/unreviewed source/)
  assert.throws(() => inspect(files,{...planFor(files),defines:{}}),/explicit unbound/)
  assert.throws(() => inspect(files,{...planFor(files),fields:['shell.flags.unavailable']}),/zero-argument/)
  assert.throws(() => inspect(alter('preload',files['src/preload.ts'].replace('"electron"','"./platform"'))),/contextBridge/)
  assert.throws(() => inspect(alter('exports',files['src/exports.ts'].replace('{flags}','{flags,...mutable}'))),/static object/)
  assert.throws(() => inspect(alter('flags',files['src/flags.ts'].replace('preview()','preview(1)'))),/zero-argument/)
  assert.throws(() => inspect(files,{...planFor(files),fields:['shell.flags.__proto__']}),/bad field/)
  const viaDefault = alter('flags',files['src/flags.ts'].replace('{isPreview as preview}','preview'))
  viaDefault['src/build.ts'] = 'export default function () { return BUILD_KIND === "preview" }'
  assert.throws(() => inspect(viaDefault),/expected default object/)
  for (const extra of ['import other from "./flags";','import * as other from "./x/../flags";',
    'import {default as other} from "./flags.js";']) {
    const code = 'import flags from "./flags";' + extra + 'export const shell = {flags,init:(other.preview=false)};'
    assert.throws(() => inspect(alter('exports',code)),/static object|additional use/)
    assert.throws(() => inspect(alter('exports',code.replace('init:(other.preview=false)','other'))),/additional use/)
  }
  for (const mutation of ['shell.flags.preview = false;', 'flags.preview = false;',
    'import other from "./flags"; other.preview = false;',
    'import * as flagsCopy from "./flags"; flagsCopy.default.preview = false;',
    'Object.assign(shell.flags, { preview:false });', 'const alias = flags; alias.preview = false;']) {
    assert.throws(() => inspect(alter('exports',files['src/exports.ts'] + mutation)),/additional use/)
  }
  for (const code of [
    'export function isPreview() { return process.env.BUILD_KIND === "preview" }',
    'export function isPreview() { callService(); return BUILD_KIND === "preview" }',
    'const BUILD_KIND = "preview"; export function isPreview() { return BUILD_KIND === "preview" }',
    'export async function isPreview() { return BUILD_KIND === "preview" }',
    'export function isPreview(BUILD_KIND) { return BUILD_KIND === "preview" }',
  ]) assert.throws(() => inspect(alter('build',code)),/Preload plan:/)
})
