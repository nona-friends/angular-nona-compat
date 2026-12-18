import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile, copyFile, mkdir, readdir, chmod } from 'node:fs/promises'
import { join } from 'node:path'

const framework = process.argv[2]
assert.ok(['vue','angular'].includes(framework))
const assets = 'release'
const evidence = 'verified'
const packageJson = JSON.parse(await readFile('package.json', 'utf8'))
const outputName = framework + '-ticket-desk-linux-x64'
assert.equal(packageJson.version, '0.1.0')
await mkdir(assets, {recursive:true})
const checksum = async file => createHash('sha256').update(await readFile(file)).digest('hex')
const observations = []
for (const size of [250, 1000]) {
  const directory = join(evidence, framework + '-desk-' + size + '-evidence')
  const binary = join(directory, framework === 'vue' ? 'native' : '18/probe')
  const receipts = join(directory, 'receipts')
  const hash = await checksum(binary)
  const recorded = (await readFile(join(receipts,'SHA256SUMS'),'utf8')).trim().split(/\s+/)[0]
  assert.equal(hash, recorded, 'The delivered ELF must match the accepted binary')
  const header = await readFile(binary)
  assert.equal(header.subarray(0,4).toString('hex'), '7f454c46', 'ELF header')
  assert.equal(header[4], 2, 'ELF64')
  assert.equal(header.readUInt16LE(18), 62, 'ELF x86-64')
  const metrics = JSON.parse(await readFile(join(receipts,'metrics.json'),'utf8'))
  const consumerLock = JSON.parse(await readFile(join(receipts,'consumer-lock.json'),'utf8'))
  assert.equal(consumerLock.packages['node_modules/' + packageJson.name].version, packageJson.version)
  const frameworkName = framework === 'vue' ? '@vue/runtime-core' : '@angular/core'
  const pinnedVersion = framework === 'vue' ? packageJson.dependencies[frameworkName] :
    JSON.parse(await readFile('matrix/18/package.json','utf8')).dependencies[frameworkName]
  assert.equal(consumerLock.packages['node_modules/' + frameworkName].version, pinnedVersion)
  assert.equal(metrics.records, size)
  assert.equal(metrics.samples, 30)
  assert.equal(metrics.native_editor_cycles, size === 250 ? 100 : 0)
  const log = await readFile(join(receipts,'desktop.log'),'utf8')
  assert.ok(log.includes('PASS native desk scenario and responsiveness'))
  assert.ok((await readFile(join(receipts,'events.log'),'utf8')).split(/\r?\n/).includes('closed'))
  const name = size === 250 ? outputName : outputName + '-1000-verified'
  await copyFile(binary, join(assets,name))
  await chmod(join(assets,name), 0o755)
  observations.push({asset:name, sha256:hash, consumer_lock_sha256:await checksum(join(receipts,'consumer-lock.json')), ...metrics})
}

const external = join(evidence, 'consumer')
const externalBinary = join(external, 'consumer-native')
const externalReceipts = join(external, 'consumer-receipts')
const externalHash = await checksum(externalBinary)
const externalRecorded = (await readFile(join(externalReceipts,'SHA256SUMS'),'utf8')).trim().split(/\s+/)[0]
assert.equal(externalHash, externalRecorded, 'External consumer ELF checksum mismatch')
assert.ok((await readFile(join(externalReceipts,'desktop.log'),'utf8')).includes('PASS installed consumer native ELF'))
assert.ok((await readFile(join(externalReceipts,'events.log'),'utf8')).split(/\r?\n/).includes('closed'))

const versions = {}
if (framework === 'vue') versions.vue = packageJson.dependencies['@vue/runtime-core']
else for (const major of [18,19,20,21,22]) {
  const row = JSON.parse(await readFile('matrix/' + major + '/package.json','utf8'))
  versions[major] = row.dependencies['@angular/core']
}
const manifest = {
  package: packageJson.name, version: packageJson.version, source_commit: process.env.GITHUB_SHA,
  ref: process.env.GITHUB_REF_NAME, ci_run: process.env.GITHUB_RUN_ID,
  build_node: process.version, framework_versions: versions,
  nona: {version:'v0.38.0', sdk_sha256:'809bdfa515a4336709f30374910bfe43659636896a3dbec13ae4551160c70da5'},
  target:'linux-x86_64 Ubuntu 24.04 GTK 4.14+',
  binaries: observations.map(({asset, sha256}) => ({asset, sha256}))
}
assert.match(manifest.source_commit || '', /^[a-f0-9]{40}$/)
assert.match(manifest.ci_run || '', /^\d+$/)
await writeFile(join(assets,'build-manifest.json'), JSON.stringify(manifest,null,2)+'\n')
await writeFile(join(assets,'test-report.json'), JSON.stringify({
  ...manifest, result:'pass', desktop: observations,
  consumer: {result:'pass', sha256:externalHash, framework_major:framework === 'angular' ? 18 : 3,
    native_evidence:'native-evidence.tar.gz'},
  notes:'Hosted native observations use X11/Xvfb. Timing includes accessibility-query and input dispatch overhead. Full workflow job outcomes are linked by ci_run.'
},null,2)+'\n')
await copyFile('SYSTEM-REQUIREMENTS.md',join(assets,'SYSTEM-REQUIREMENTS.md'))
await copyFile('CHANGELOG.md',join(assets,'CHANGELOG.md'))
const filenames = (await readdir(assets)).filter(name => name !== 'SHA256SUMS').sort()
const hashes = await Promise.all(filenames.map(async name => (await checksum(join(assets,name))) + '  ' + name))
await writeFile(join(assets,'SHA256SUMS'), hashes.join('\n')+'\n')
console.log('PASS release assembly:', filenames.join(', '))
