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

function inspect(sources = files, plan = planFor(sources)) {
  const dir = mkdtempSync(join(tools,'preload-'))
  try {
    mkdirSync(join(dir,'src'))
    for (const [name,code] of Object.entries(sources)) writeFileSync(join(dir,name),code)
    const path = join(dir,'review.json')
    writeFileSync(path,JSON.stringify(plan))
    return readPreload(babel,dir,path)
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
