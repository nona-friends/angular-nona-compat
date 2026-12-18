import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, copyFile, writeFile, readFile, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'

const framework = process.argv[2]
const root = process.cwd()
await mkdir('out', {recursive:true})
const directory = await mkdtemp(resolve(root,'out/release-validator-'))
for (const name of ['package.json','SYSTEM-REQUIREMENTS.md','CHANGELOG.md']) {
  await copyFile(name, resolve(directory,name))
}
if (framework === 'angular') {
  for (const major of [18,19,20,21,22]) {
    await mkdir(resolve(directory,'matrix',String(major)),{recursive:true})
    await copyFile('matrix/' + major + '/package.json', resolve(directory,'matrix',String(major),'package.json'))
  }
}
// Synthetic validator fixture only. This is deliberately not a runnable ELF.
const header = Buffer.alloc(64)
header.set([0x7f,0x45,0x4c,0x46,2])
header.writeUInt16LE(62,18)
const sha = createHash('sha256').update(header).digest('hex')
for (const size of [250,1000]) {
  const base = resolve(directory,'verified',framework + '-desk-' + size + '-evidence')
  await mkdir(resolve(base,'receipts'),{recursive:true})
  if (framework === 'angular') await mkdir(resolve(base,'18'))
  await writeFile(resolve(base,framework === 'vue' ? 'native' : '18/probe'),header)
  await writeFile(resolve(base,'receipts','SHA256SUMS'),sha + '  synthetic-fixture\n')
  await writeFile(resolve(base,'receipts','metrics.json'),JSON.stringify({records:size,samples:30,native_editor_cycles:size===250?100:0}))
  await writeFile(resolve(base,'receipts','desktop.log'),'PASS native desk scenario and responsiveness\n')
  await writeFile(resolve(base,'receipts','events.log'),'closed\n')
  const packageJson = JSON.parse(await readFile(resolve(directory,'package.json'),'utf8'))
  const frameworkName = framework === 'vue' ? '@vue/runtime-core' : '@angular/core'
  const version = framework === 'vue' ? packageJson.dependencies[frameworkName] :
    JSON.parse(await readFile(resolve(directory,'matrix/18/package.json'),'utf8')).dependencies[frameworkName]
  await writeFile(resolve(base,'receipts','consumer-lock.json'), JSON.stringify({packages:{
    ['node_modules/' + packageJson.name]:{version:packageJson.version},
    ['node_modules/' + frameworkName]:{version}
  }}))
}
const env = {...process.env,GITHUB_SHA:'a'.repeat(40),GITHUB_REF_NAME:'test-fixture',GITHUB_RUN_ID:'1'}
await mkdir(resolve(directory,'verified/consumer/consumer-receipts'),{recursive:true})
await writeFile(resolve(directory,'verified/consumer/consumer-native'),header)
await writeFile(resolve(directory,'verified/consumer/consumer-receipts/SHA256SUMS'),sha+'  synthetic-consumer\n')
await writeFile(resolve(directory,'verified/consumer/consumer-receipts/desktop.log'),'PASS installed consumer native ELF\n')
await writeFile(resolve(directory,'verified/consumer/consumer-receipts/events.log'),'closed\n')
function assemble() {
  return spawnSync(process.execPath,[resolve(root,'ci/assemble-release.mjs'),framework],{cwd:directory,encoding:'utf8',env})
}
const good = assemble()
assert.equal(good.status,0,good.stderr)
assert.ok((await readdir(resolve(directory,'release'))).includes('SHA256SUMS'))
assert.match(await readFile(resolve(directory,'release','SHA256SUMS'),'utf8'), /build-manifest\.json/)
await writeFile(resolve(directory,'verified',framework + '-desk-250-evidence','receipts','SHA256SUMS'),'0'.repeat(64)+'  synthetic-fixture\n')
const bad = assemble()
assert.notEqual(bad.status,0)
assert.match(bad.stderr,/must match the accepted binary/)
console.log('PASS synthetic release manifest and checksum rejection (no real release evidence)')
