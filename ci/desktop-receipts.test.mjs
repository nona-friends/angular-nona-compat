import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {collect, suites} from './desktop-receipts.mjs'

const hash = 'b'.repeat(64)
const base = {revision:'a'.repeat(40), treeSha256:hash, outputSha256:hash,
  packageIntegrity:'sha512-' + Buffer.alloc(64).toString('base64'), unchanged:true, ngcExit:0,
  cliExit:2, nativeLink:'blocked', elfBuild:'not attempted', elf:null}

test('each GTK scenario has exactly one job and a proof file', () => {
  const workflow = readFileSync(new URL('../.github/workflows/desktop-aot.yml',import.meta.url),'utf8')
  assert.ok(workflow.includes('suite: [' + Object.keys(suites).join(', ') + ']'))
  const assigned = {}
  for (const step of workflow.split(/^      - name: /m)) {
    const match = step.match(/node ci\/unchanged\/([\w-]+)\.test\.mjs .* --elf$/m)
    if (!match) continue
    const name = match[1]
    const group = step.match(/^        if: matrix.suite == '([\w-]+)'$/m)?.[1]
    assert.ok(suites[group]?.includes(name),name)
    assert.equal(assigned[name],undefined,name)
    assigned[name] = group
    assert.ok(workflow.includes('out/desktop-tools/' + name + '-native/' + name + '-proof.json'))
    assert.ok(workflow.includes('out/desktop-tools/' + name + '-native/receipts/'))
  }
  assert.deepEqual(Object.keys(assigned).sort(),Object.values(suites).flat().sort())
})

test('incomplete or inconsistent jobs cannot produce a combined receipt', t => {
  const root = mkdtempSync(join(tmpdir(),'desktop-receipts-'))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const output = join(root,'combined')
  const put = (dir,file,data) => writeFileSync(join(dir,file),data)
  for (const [suite,names] of Object.entries(suites)) {
    const input = join(root,'desktop-check-' + suite)
    mkdirSync(join(input,'build'),{recursive:true})
    put(input,'receipt.json',JSON.stringify(base))
    for (const name of ['inspection','requirements','styles']) put(input,'build/' + name + '.json','{}')
    for (const name of names) {
      const dir = join(input,name + '-native')
      mkdirSync(join(dir,'receipts'),{recursive:true})
      put(dir,name + '-proof.json',JSON.stringify({elf:{sha256:hash}}))
      put(dir,'receipts/SHA256SUMS',hash + '  application\n')
      for (const mode of name === 'target' ? ['target','target-packaged'] : [name]) {
        const result = join(dir,'receipts',name === 'target' ? mode : '')
        mkdirSync(result,{recursive:true})
        put(result,'native.exit','0\n')
        put(result,'libraries.txt','libgtk-4.so.1\n')
        put(result,'gtk.log','PASS native GTK X11 ' + mode + ' input, cleanup and exit 0\n')
      }
    }
  }
  const input = join(root,'desktop-check-layout')
  for (const field of ['treeSha256','revision','outputSha256','packageIntegrity']) {
    put(input,'receipt.json',JSON.stringify({...base,[field]:'different'}))
    assert.throws(() => collect(root,output),new RegExp(field))
  }
  put(input,'receipt.json',JSON.stringify(base))
  const dir = join(input,'query-native/receipts')
  put(dir,'native.exit','1')
  assert.throws(() => collect(root,output),/native.exit/)
  put(dir,'native.exit','0')
  put(dir,'SHA256SUMS','c'.repeat(64) + '  application\n')
  assert.throws(() => collect(root,output),/SHA256SUMS/)
  put(dir,'SHA256SUMS',hash + '  application\n')
  rmSync(join(dir,'gtk.log'))
  assert.throws(() => collect(root,output),/gtk.log/)
  const pass = 'PASS native GTK X11 query input, cleanup and exit 0\n'
  put(dir,'gtk.log',pass.replace('query','lookup'))
  assert.throws(() => collect(root,output),/gtk.log/)
  put(dir,'gtk.log',pass.repeat(2))
  assert.throws(() => collect(root,output),/gtk.log/)
  put(dir,'gtk.log',pass)
  put(dir,'libraries.txt','libgtk-4.so.1 => not found')
  assert.throws(() => collect(root,output),/libraries.txt/)
  put(dir,'libraries.txt','libgtk-4.so.1')
  const packaged = join(root,'desktop-check-platform/target-native/receipts/target-packaged')
  put(packaged,'native.exit','1')
  assert.throws(() => collect(root,output),/target-packaged\/native.exit/)
  put(packaged,'native.exit','0')
  collect(root,output)
  assert.deepEqual(JSON.parse(readFileSync(join(output,'receipt.json'))),base)
  for (const name of Object.values(suites).flat()) {
    for (const mode of name === 'target' ? ['target','target-packaged'] : ['']) {
      assert.equal(readFileSync(join(output,name + '-native/receipts',mode,'native.exit'),'utf8').trim(),'0')
    }
  }
})
