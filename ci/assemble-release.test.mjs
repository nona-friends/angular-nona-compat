import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, copyFile, writeFile, readFile, readdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

const framework = process.argv[2]
const root = process.cwd()
await mkdir('out', {recursive:true})
const directory = await mkdtemp(resolve(root,'out/release-validator-'))
for (const name of ['package.json','SYSTEM-REQUIREMENTS.md','CHANGELOG.md']) {
  await copyFile(name, resolve(directory,name))
}
const packageJson = JSON.parse(await readFile(resolve(directory,'package.json'),'utf8'))
const pkg = 'node_modules/' + packageJson.name
const asset = packageJson.name + '-' + packageJson.version + '.tgz'
const tarball = resolve(directory, 'release', asset)
const integrity = bytes => 'sha512-' + createHash('sha512').update(bytes).digest('base64')
let archive
if (framework === 'angular') {
  assert.equal(packageJson.version, '0.3.0')
  await mkdir(resolve(directory, 'release'))
  const npm = process.env.npm_execpath ?? (process.platform === 'win32'
    ? resolve(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js') : null)
  const args = ['pack', '--offline', '--ignore-scripts', '--silent', '--pack-destination', resolve(directory, 'release')]
  execFileSync(npm ? process.execPath : 'npm', npm ? [npm, ...args] : args, {cwd:root})
  archive = await readFile(tarball)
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
const forms = resolve(directory, 'verified/forms')
const evidence = resolve(directory, 'release/native-evidence.tar.gz')
const rowPaths = [18,19,20,21,22].map(major => './forms-row-' + major)
const packForms = (...exclude) => execFileSync('tar', ['-czf', evidence, '--exclude=forms.js', '--exclude=workspace.js', ...exclude, '-C', dirname(forms), './forms', ...rowPaths])
if (archive) {
  await mkdir(forms, {recursive:true})
  for (const [i, path] of rowPaths.entries()) {
    const major = 18 + i
    const target = resolve(dirname(forms), path)
    await mkdir(target)
    await writeFile(resolve(target, 'forms.js'), header)
    await writeFile(resolve(target, 'workspace.js'), header)
    const pinned = JSON.parse(await readFile('matrix/' + major + '/package.json', 'utf8'))
    const core = pinned.dependencies['@angular/core']
    const packages = {
      [pkg]: {version:packageJson.version, integrity:integrity(archive)},
      'node_modules/typescript': {version:pinned.devDependencies.typescript},
    }
    for (const name of ['core','common','forms','platform-browser','compiler','compiler-cli']) {
      packages['node_modules/@angular/' + name] = {version:core}
    }
    const lock = JSON.stringify({packages})
    await writeFile(resolve(target, 'package-lock.json'), lock)
    const coreOnly = Object.fromEntries(Object.entries(packages)
      .filter(([name]) => !['forms','common','platform-browser'].some(peer => name === 'node_modules/@angular/' + peer)))
    const workspaceLock = JSON.stringify({packages:coreOnly})
    await writeFile(resolve(target, 'workspace-lock.json'), workspaceLock)
    await writeFile(resolve(target, 'results.json'), JSON.stringify({
      major, core, commit:'a'.repeat(40), forms:sha, workspace:sha,
      lock:createHash('sha256').update(lock).digest('hex'),
      workspaceLock:createHash('sha256').update(workspaceLock).digest('hex'),
    }))
  }
  await writeFile(resolve(forms, 'consumer-forms'), header)
  await writeFile(resolve(forms, 'SHA256SUMS'), sha + '  consumer-forms\n')
  await writeFile(resolve(forms, 'forms.log'), 'Synthetic fixture\nPASS Angular forms GTK X11\n')
  await writeFile(resolve(forms, 'libraries.txt'), 'libgtk-4.so.1 => fixture\n')
  packForms('--exclude=consumer-forms')
}
const locks = []
for (const size of [250,1000]) {
  const base = resolve(directory,'verified',framework + '-desk-' + size + '-evidence')
  await mkdir(resolve(base,'receipts'),{recursive:true})
  if (framework === 'angular') await mkdir(resolve(base,'18'))
  await writeFile(resolve(base,framework === 'vue' ? 'native' : '18/probe'),header)
  await writeFile(resolve(base,'receipts','SHA256SUMS'),sha + '  synthetic-fixture\n')
  await writeFile(resolve(base,'receipts','metrics.json'),JSON.stringify({records:size,samples:30,native_editor_cycles:size===250?100:0}))
  await writeFile(resolve(base,'receipts','desktop.log'),'PASS native desk scenario and responsiveness\n')
  await writeFile(resolve(base,'receipts','events.log'),'closed\n')
  const frameworkName = framework === 'vue' ? '@vue/runtime-core' : '@angular/core'
  const version = framework === 'vue' ? packageJson.dependencies[frameworkName] :
    JSON.parse(await readFile(resolve(directory,'matrix/18/package.json'),'utf8')).dependencies[frameworkName]
  const lock = resolve(base,'receipts','consumer-lock.json')
  locks.push(lock)
  await writeFile(lock, JSON.stringify({packages:{
    [pkg]:{version:packageJson.version, ...(archive && {integrity:integrity(archive), resolved:'file:' + asset})},
    ['node_modules/' + frameworkName]:{version}
  }}))
}
const env = {...process.env,GITHUB_SHA:'a'.repeat(40),GITHUB_REF_NAME:'test-fixture',GITHUB_RUN_ID:'1'}
if (archive) Object.assign(env, {GITHUB_REF_TYPE:'tag', GITHUB_REF_NAME:'v' + packageJson.version})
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
if (archive) {
  const manifest = JSON.parse(await readFile(resolve(directory, 'release/build-manifest.json'), 'utf8'))
  assert.deepEqual(manifest.tarball, {asset, integrity:integrity(archive)})
  const report = JSON.parse(await readFile(resolve(directory, 'release/test-report.json'), 'utf8'))
  assert.deepEqual(report.forms, {
    logical_majors:[18,19,20,21,22], workspace_majors:[18,19,20,21,22],
    native: {result:'pass', framework_major:18, display:'X11/Xvfb', sha256:sha, binary_included:false,
      native_evidence:'native-evidence.tar.gz', receipt_directory:'forms/'}
  })
  const sums = await readFile(resolve(directory, 'release/SHA256SUMS'), 'utf8')
  assert.ok(sums.includes(createHash('sha256').update(archive).digest('hex') + '  ' + asset + '\n'))
  const reject = reason => {
    const result = assemble()
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, reason)
  }
  const rejectForms = async (name, value, reason) => {
    const path = resolve(forms, name)
    const original = await readFile(path)
    await writeFile(path, value)
    reject(reason)
    await writeFile(path, original)
  }
  await rejectForms('../forms-row-18/forms.js', 'incorrect bundle', /AOT bundle hash mismatch for forms/)
  await rejectForms('../forms-row-21/workspace.js', 'incorrect bundle', /AOT bundle hash mismatch for workspace/)
  await rejectForms('../forms-row-20/results.json', '{}', /Forms consumer revision or compiler row mismatch/)
  await rejectForms('../forms-row-19/workspace-lock.json', '{}', /Forms consumer lock mismatch/)
  await rejectForms('../forms-row-22/package-lock.json', '{}', /Forms consumer lock mismatch/)
  await rejectForms('consumer-forms', Buffer.alloc(64), /ELF header/)
  await rejectForms('SHA256SUMS', '0'.repeat(64) + '  consumer-forms\n', /Angular forms ELF checksum mismatch/)
  await rejectForms('SHA256SUMS', sha + '  consumer-native\n', /Angular forms ELF checksum mismatch/)
  await rejectForms('forms.log', 'missing PASS Angular forms GTK X11\n', /Missing Angular forms GTK X11 success marker/)
  await rejectForms('libraries.txt', 'libgtk-4.so.1 => not found\n', /Missing or unresolved Angular forms libraries/)
  await rejectForms('libraries.txt', 'other library\n', /Forms receipt differs from native evidence/)
  packForms()
  reject(/Forms ELF included in native evidence/)
  packForms('--exclude=consumer-forms', '--exclude=forms.log')
  reject(/Missing native evidence: .*forms\.log/)
  packForms('--exclude=consumer-forms')
  env.GITHUB_REF_NAME = 'v0.2.0'
  reject(/Release ref must match package version/)
  env.GITHUB_REF_TYPE = 'branch'
  env.GITHUB_REF_NAME = 'version/test-fixture'
  assert.equal(assemble().status, 0, 'A branch name must not be validated as a tag')
  const setIntegrity = async (path, bytes) => {
    const data = JSON.parse(await readFile(path, 'utf8'))
    data.packages[pkg].integrity = integrity(bytes)
    await writeFile(path, JSON.stringify(data))
  }
  for (const [index, size] of [250, 1000].entries()) {
    await setIntegrity(locks[index], Buffer.from('other archive'))
    reject(new RegExp('Desk ' + size + ' tarball integrity mismatch'))
    await setIntegrity(locks[index], archive)
  }

  // Even matching lock digests must not admit an altered distribution.
  // Only copy files from the already validated allowlist, never extract paths.
  const members = execFileSync('tar', ['-tzf', '-'], {input:archive, encoding:'utf8'}).trimEnd().split(/\r?\n/)
  for (const member of members) {
    const path = resolve(directory, member)
    await mkdir(dirname(path), {recursive:true})
    await copyFile(resolve(root, member.slice('package/'.length)), path)
  }
  const altered = async (files, reason) => {
    const bytes = execFileSync('tar', ['-czf', '-', ...files], {cwd:directory})
    await writeFile(tarball, bytes)
    for (const lock of locks) await setIntegrity(lock, bytes)
    reject(reason)
  }
  const accessor = 'package/optional/forms.ts'
  await altered(members.filter(name => name !== accessor), /Unexpected or missing Angular package files/)
  await writeFile(resolve(directory, accessor), 'export {}\n')
  await altered(members, /Packed file differs from release source: optional\/forms\.ts/)
  await copyFile('optional/forms.ts', resolve(directory, accessor))
  const controls = 'package/src/controls.ts'
  await altered(members.filter(name => name !== controls), /Unexpected or missing Angular package files/)
  const extra = 'package/consumer/fixture.json'
  await mkdir(dirname(resolve(directory, extra)), {recursive:true})
  await writeFile(resolve(directory, extra), '{}')
  await altered([...members, extra], /Unexpected or missing Angular package files/)
  const metadata = resolve(directory, 'package/package.json')
  await writeFile(metadata, JSON.stringify({...packageJson, version:'0.2.0'}))
  await altered(members, /Packed package version mismatch/)
  await copyFile('package.json', metadata)
  await writeFile(resolve(directory, controls), 'export {}\n')
  await altered(members, /Packed file differs from release source: src\/controls\.ts/)
  await writeFile(tarball, archive)
  for (const lock of locks) await setIntegrity(lock, archive)
  console.log('PASS offline package contents, release ref and independent desk lock integrity checks')
  console.log('PASS synthetic Angular forms ELF, receipts, evidence archive and package checks')
}
await writeFile(resolve(directory,'verified',framework + '-desk-250-evidence','receipts','SHA256SUMS'),'0'.repeat(64)+'  synthetic-fixture\n')
const bad = assemble()
assert.notEqual(bad.status,0)
assert.match(bad.stderr,/must match the accepted binary/)
console.log('PASS synthetic release manifest and checksum rejection (no real release evidence)')
