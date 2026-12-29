import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile, copyFile, mkdir, readdir, chmod, lstat } from 'node:fs/promises'
import { join } from 'node:path'

const framework = process.argv[2]
assert.ok(['vue','angular'].includes(framework))
const assets = 'release'
const evidence = 'verified'
const packageJson = JSON.parse(await readFile('package.json', 'utf8'))
const outputName = framework + '-ticket-desk-linux-x64'
const majors = [18, 19, 20, 21, 22]
assert.equal(packageJson.version, framework === 'angular' ? '0.3.0' : '0.1.0')
if (process.env.GITHUB_REF_TYPE === 'tag') {
  assert.equal(process.env.GITHUB_REF_NAME, 'v' + packageJson.version, 'Release ref must match package version')
}
await mkdir(assets, {recursive:true})
const checksum = async file => createHash('sha256').update(await readFile(file)).digest('hex')
async function angularTarball() {
  assert.equal(packageJson.name, 'angular-nona-compat')
  const asset = packageJson.name + '-' + packageJson.version + '.tgz'
  const path = join(assets, asset)
  const packages = (await readdir(assets)).filter(name => name.endsWith('.tgz'))
  assert.ok(packages.length === 1 && packages[0] === asset && (await lstat(path)).isFile(),
    'Expected a single regular Angular package tarball')
  const bytes = await readFile(path)
  const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64')
  // Use the same bytes for integrity and inspection. Stream members to stdout,
  // never unpack paths from a release candidate into the checkout.
  const tar = (...args) => execFileSync('tar', args, {input: bytes})
  const files = [
    'package.json', 'README.md', 'SPEC.md', 'SYSTEM-REQUIREMENTS.md',
    'consumer-cli.mjs', 'inspect-cli.mjs', 'aot-graph.mjs', 'tsconfig.base.json', 'ci/build-elf.sh',
    'workspace-cli.mjs', 'workspace/compile.mjs', 'workspace/native.mjs', 'workspace/styles.mjs',
    'workspace/preload.mjs', 'workspace/lookup.ts', 'workspace/requirements.mjs',
    'workspace/module-legacy.ts', 'workspace/module-current.ts',
    'workspace/animations.ts', 'workspace/opacity-player.ts',
    'workspace/media-query.mjs', 'workspace/gtk-drop-policy.mjs', 'workspace/gtk-select.mjs',
    'workspace/target.mjs',
    'workspace/bridge.ts', 'workspace/css.ts', 'workspace/presentation.ts', 'workspace/timers.ts', 'workspace/viewport.ts',
    'src/tree.ts', 'src/runtime.ts', 'src/scene.ts', 'src/native.ts', 'src/controls.ts', 'optional/forms.ts',
    ...majors.flatMap(major => ['package.json', 'package-lock.json', 'scheduling.ts']
      .map(file => 'matrix/' + major + '/' + file)),
  ]
  const entries = tar('-tzf', '-').toString('utf8').trimEnd().split(/\r?\n/)
  assert.ok(entries.length === files.length && files.every(file => entries.includes('package/' + file)),
    'Unexpected or missing Angular package files')
  for (const file of files) {
    const member = tar('-xOzf', '-', 'package/' + file)
    if (file === 'package.json') {
      const packed = JSON.parse(member.toString('utf8'))
      assert.equal(packed.name, packageJson.name, 'Packed package name mismatch')
      assert.equal(packed.version, packageJson.version, 'Packed package version mismatch')
    }
    // Compare file contents, independent of executable modes on the build host.
    assert.ok(member.length && member.equals(await readFile(new URL('../' + file, import.meta.url))),
      'Packed file differs from release source: ' + file)
  }
  return {asset, integrity}
}
function checkElf(header) {
  assert.equal(header.subarray(0,4).toString('hex'), '7f454c46', 'ELF header')
  assert.equal(header[4], 2, 'ELF64')
  assert.equal(header.readUInt16LE(18), 62, 'ELF x86-64')
}

async function angularForms() {
  const directory = join(evidence, 'forms')
  const receipts = ['SHA256SUMS', 'forms.log', 'libraries.txt']
  const files = ['consumer-forms', ...receipts]
  assert.deepEqual((await readdir(directory)).sort(), files.sort(), 'Unexpected or missing Angular forms artifact files')
  for (const name of files) assert.ok((await lstat(join(directory, name))).isFile(), 'Expected a regular forms file')
  const binary = await readFile(join(directory, 'consumer-forms'))
  checkElf(binary)
  const sha256 = createHash('sha256').update(binary).digest('hex')
  const receipt = name => readFile(join(directory, name), 'utf8')
  assert.equal(await receipt('SHA256SUMS'), sha256 + '  consumer-forms\n', 'Angular forms ELF checksum mismatch')
  assert.ok((await receipt('forms.log')).split(/\r?\n/).includes('PASS Angular forms GTK X11'),
    'Missing Angular forms GTK X11 success marker')
  const libraries = await receipt('libraries.txt')
  assert.ok(libraries.trim() && !/\bnot found\b/i.test(libraries), 'Missing or unresolved Angular forms libraries')

  // Publish only the receipts. Verify their bytes in the actual release archive.
  const archive = join(assets, 'native-evidence.tar.gz')
  const entries = execFileSync('tar', ['-tzf', archive], {encoding:'utf8'}).trimEnd().split(/\r?\n/)
  assert.ok(!entries.some(path => /(^|\/)consumer-forms$/.test(path)), 'Forms ELF included in native evidence')
  for (const name of receipts) {
    const member = './forms/' + name
    assert.ok(entries.includes(member), 'Missing native evidence: ' + member)
    const bytes = await readFile(join(directory, name))
    const packed = execFileSync('tar', ['-xOzf', archive, member], {maxBuffer: bytes.length + 1024})
    assert.ok(packed.equals(bytes), 'Forms receipt differs from native evidence: ' + name)
  }
  const checked = []
  for (const major of majors) {
    const row = 'forms-row-' + major
    const path = join(evidence, row)
    const pinned = JSON.parse(await readFile('matrix/' + major + '/package.json', 'utf8'))
    const core = pinned.dependencies['@angular/core']
    const result = JSON.parse(await readFile(join(path, 'results.json'), 'utf8'))
    assert.ok(result.major === major && result.core === core && result.commit === process.env.GITHUB_SHA,
      'Forms consumer revision or compiler row mismatch')
    for (const name of ['forms', 'workspace']) {
      const bundle = join(path, name + '.js')
      const stat = await lstat(bundle)
      assert.ok(stat.isFile() && stat.size > 0)
      assert.equal(result[name], await checksum(bundle), 'AOT bundle hash mismatch for ' + name)
      assert.ok(!entries.includes('./' + row + '/' + name + '.js'), 'AOT bundle included in native evidence')
    }
    for (const [filename, hash, extras] of [
      ['workspace-lock.json', result.workspaceLock, []],
      ['package-lock.json', result.lock, ['common', 'forms', 'platform-browser']],
    ]) {
      const lock = join(path, filename)
      assert.equal(hash, await checksum(lock), 'Forms consumer lock mismatch')
      const packages = JSON.parse(await readFile(lock, 'utf8')).packages
      for (const name of ['core', 'compiler', 'compiler-cli', ...extras]) {
        assert.equal(packages['node_modules/@angular/' + name].version, core, 'Forms dependency ' + name)
      }
      if (!extras.length) assert.ok(!packages['node_modules/@angular/forms'], 'Unexpected forms dependency')
      assert.equal(packages['node_modules/typescript'].version, pinned.devDependencies.typescript)
      const installed = packages['node_modules/' + packageJson.name]
      assert.equal(installed.version, packageJson.version)
      assert.equal(installed.integrity, tarball.integrity, 'Forms package integrity')
    }
    for (const name of ['results.json', 'package-lock.json', 'workspace-lock.json']) {
      const file = await readFile(join(path, name))
      const member = './' + row + '/' + name
      assert.ok(entries.includes(member), 'Missing forms row in native evidence')
      const packed = execFileSync('tar', ['-xOzf', archive, member], {maxBuffer: file.length + 1024})
      assert.ok(packed.equals(file), 'Mismatched forms row in native evidence')
    }
    checked.push(major)
  }
  return {
    logical_majors: checked, workspace_majors: checked,
    native: {result:'pass', framework_major:18, display:'X11/Xvfb', sha256, binary_included:false,
      native_evidence:'native-evidence.tar.gz', receipt_directory:'forms/'}
  }
}

const tarball = framework === 'angular' ? await angularTarball() : undefined
const forms = framework === 'angular' ? await angularForms() : undefined
const observations = []
for (const size of [250, 1000]) {
  const directory = join(evidence, framework + '-desk-' + size + '-evidence')
  const binary = join(directory, framework === 'vue' ? 'native' : '18/probe')
  const receipts = join(directory, 'receipts')
  const hash = await checksum(binary)
  const recorded = (await readFile(join(receipts,'SHA256SUMS'),'utf8')).trim().split(/\s+/)[0]
  assert.equal(hash, recorded, 'The delivered ELF must match the accepted binary')
  checkElf(await readFile(binary))
  const metrics = JSON.parse(await readFile(join(receipts,'metrics.json'),'utf8'))
  const consumerLock = JSON.parse(await readFile(join(receipts,'consumer-lock.json'),'utf8'))
  const installed = consumerLock.packages['node_modules/' + packageJson.name]
  assert.equal(installed.version, packageJson.version)
  if (tarball) {
    assert.equal(installed.integrity, tarball.integrity, 'Desk ' + size + ' tarball integrity mismatch')
  }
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
else for (const major of majors) {
  const row = JSON.parse(await readFile('matrix/' + major + '/package.json','utf8'))
  versions[major] = row.dependencies['@angular/core']
}
const manifest = {
  package: packageJson.name, version: packageJson.version, tarball, source_commit: process.env.GITHUB_SHA,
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
  ...manifest, result:'pass', desktop: observations, forms,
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
