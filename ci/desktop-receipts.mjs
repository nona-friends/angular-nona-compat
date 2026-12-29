import assert from 'node:assert/strict'
import {cpSync, mkdirSync, readFileSync, readdirSync} from 'node:fs'
import {join} from 'node:path'

export const suites = {
  controls: ['guards','animations','drops'],
  platform: ['builtins','target','host-values'],
  layout: ['lookup','media','query'],
}

function checkRun(read, receipt, mode) {
  assert.equal(read(receipt + 'native.exit'),'0',receipt + 'native.exit')
  const libraries = read(receipt + 'libraries.txt')
  assert.match(libraries,/\blibgtk-4\.so\.1\b/,receipt + 'libraries.txt')
  assert.doesNotMatch(libraries,/lib(node|webkit|cef)|not found/i,receipt + 'libraries.txt')
  const passed = read(receipt + 'gtk.log').split(/\r?\n/).filter(line => line.startsWith('PASS native GTK X11 '))
  assert.deepEqual(passed,['PASS native GTK X11 ' + mode + ' input, cleanup and exit 0'],receipt + 'gtk.log')
}

// Each runner builds its own copy of the original client. Only combine
// diagnostics for identical inputs, installed archives and Angular outputs.
export function collect(root, output) {
  const paths = []
  let reference
  for (const [suite,names] of Object.entries(suites)) {
    const dir = join(root,'desktop-check-' + suite)
    const read = file => readFileSync(join(dir,file),'utf8').trim()
    const report = JSON.parse(read('receipt.json'))
    reference ??= report
    for (const field of ['revision','treeSha256','outputSha256','packageIntegrity']) {
      assert.equal(report[field],reference[field],suite + ': ' + field)
    }
    assert.match(report.revision,/^[a-f0-9]{40}$/)
    for (const field of ['treeSha256','outputSha256']) assert.match(report[field],/^[a-f0-9]{64}$/)
    assert.match(report.packageIntegrity,/^sha512-[A-Za-z0-9+/]{86}==$/)
    assert.equal(report.unchanged,true)
    assert.equal(report.ngcExit,0)
    assert.equal(report.cliExit,2)
    assert.equal(report.nativeLink,'blocked')
    assert.equal(report.elfBuild,'not attempted')
    assert.equal(report.elf,null)
    if (report === reference) {
      for (const file of ['receipt.json','build/inspection.json','build/requirements.json','build/styles.json']) {
        JSON.parse(read(file))
        paths.push([dir,file])
      }
    }
    const actual = readdirSync(dir).filter(name => name.endsWith('-native')).sort()
    assert.deepEqual(actual,names.map(name => name + '-native').sort(),suite)
    for (const name of names) {
      const path = name + '-native/'
      const proof = JSON.parse(read(path + name + '-proof.json'))
      assert.match(proof.elf.sha256,/^[a-f0-9]{64}$/)
      const receipt = path + 'receipts/'
      if (name === 'target') {
        for (const mode of ['target','target-packaged']) checkRun(read,receipt + mode + '/',mode)
      } else checkRun(read,receipt,name)
      assert.equal(read(receipt + 'SHA256SUMS'),proof.elf.sha256 + '  application',receipt + 'SHA256SUMS')
      paths.push([dir,path])
    }
  }
  mkdirSync(output)
  for (const [dir,path] of paths) cpSync(join(dir,path),join(output,path),{recursive:true})
  const names = Object.values(suites).flat()
  console.log('Verified matching original AOT and',names.length,'GTK builds,',
    names.reduce((count,name) => count + (name === 'target' ? 2 : 1),0),'launches')
}

if (import.meta.main) collect('out/checks','out/combined')
