import { execFileSync } from 'node:child_process'
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { adaptViews } from './sdk/memory.mjs'

const revision = '6fdd01bf2bdcee11012e77942ebdff66062b3296'
const consumer = fileURLToPath(new URL('./', import.meta.url))
const root = resolve(consumer, '../..')
const checkout = resolve(process.argv[2] ?? '../bitwarden-upstream')
const npm = process.env.npm_execpath
if (!npm) throw Error('Use npm run build:bitwarden -- <checkout> [--elf]')
const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { maxBuffer: 16 * 1024 * 1024 })
if (git('rev-parse', 'HEAD').toString().trim() !== revision) {
  throw Error('Expected bitwarden/clients at ' + revision)
}

const modules = {
  'libs/common/src/vault/enums/cipher-type.ts': 'upstream/common/cipher-type.ts',
  'libs/common/src/platform/misc/wordlist.ts': 'upstream/common/wordlist.ts',
  'libs/common/src/vault/enums/field-type.enum.ts': 'upstream/common/enums/field-type.enum.ts',
  'libs/common/src/vault/enums/linked-id-type.enum.ts': 'upstream/common/enums/linked-id-type.enum.ts',
  'libs/common/src/vault/types/union-of-values.ts': 'upstream/common/types/union-of-values.ts',
  'libs/vault/src/utils/vault-filter-predicates.ts': 'upstream/vault/utils/vault-filter-predicates.ts',
  'libs/vault/src/pipes/credit-card-number.pipe.ts': 'upstream/vault/pipes/credit-card-number.pipe.ts',
  'libs/vault/src/directives/remount-on.directive.ts': 'upstream/vault/directives/remount-on.directive.ts',
  'libs/angular/src/platform/pipes/ellipsis.pipe.ts': 'upstream/angular/ellipsis.pipe.ts',
  'libs/angular/src/pipes/pluralize.pipe.ts': 'upstream/angular/pluralize.pipe.ts',
  'apps/desktop/src/app/accounts/settings/search/search-settings.ts': 'search-settings.ts',
}
for (const file of ['data/default-passphrase-boundaries.ts', 'data/default-password-boundaries.ts']) {
  modules['libs/tools/generator/core/src/' + file] = 'upstream/generator/' + file
}
for (const file of ['layout/page.component.html', 'layout/page.component.ts', 'item/item-group.component.ts',
  'card/card-content.component.ts']) {
  modules['libs/components/src/' + file] = 'upstream/components/' + file
}

const output = resolve(root, 'out/bitwarden')
await mkdir(output, { recursive: true })
for (const artifact of ['desktop', 'desktop.js', 'witness.js', 'upstream.json', 'consumer-lock.json', 'SHA256SUMS']) {
  await rm(resolve(output, artifact), { force: true })
}
const project = await mkdtemp(resolve(output, 'consumer-'))
try {
  await compile()
} finally {
  await rm(project, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
}

async function compile() {
  const runNpm = (args, cwd) => execFileSync(process.execPath, [npm, ...args], { cwd, encoding: 'utf8' })
  const [archive] = JSON.parse(runNpm(['pack', '--json', '--pack-destination', project], root))
  const matrix = resolve(root, 'matrix/21')
  const manifest = JSON.parse(await readFile(resolve(matrix, 'package.json'), 'utf8'))
  // Take exact versions, tarball URLs and integrity hashes from both pinned projects.
  const lock = JSON.parse(await readFile(resolve(matrix, 'package-lock.json'), 'utf8'))
  const upstream = JSON.parse(git('show', revision + ':package-lock.json')).packages
  const sdk = 'node_modules/@bitwarden/sdk-internal'
  if (upstream[sdk].version !== '0.2.0-main.1389') throw Error('Unexpected SDK version')
  for (const name of [sdk, sdk + '/node_modules/type-fest', 'node_modules/tagged-tag']) {
    if (!upstream[name].integrity || lock.packages[name]) throw Error('Cannot pin ' + name)
    lock.packages[name] = upstream[name]
  }
  manifest.dependencies['@bitwarden/sdk-internal'] = upstream[sdk].version
  lock.packages[''].dependencies['@bitwarden/sdk-internal'] = upstream[sdk].version
  manifest.dependencies['angular-nona-compat'] = 'file:./' + archive.filename
  await writeFile(resolve(project, 'package.json'), JSON.stringify(manifest))
  await writeFile(resolve(project, 'package-lock.json'), JSON.stringify(lock))
  runNpm(['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--offline'], project)
  runNpm(['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'], project)
  const installed = resolve(project, sdk)
  await adaptViews(installed)
  await copyFile(resolve(installed, 'LICENSE'), resolve(output, 'LICENSE_sdk.txt'))
  await copyFile(resolve(installed, 'VERSION'), resolve(output, 'sdk-revision.txt'))
  await cp(resolve(consumer, 'src'), resolve(project, 'src'), {
    recursive: true,
    async filter(path) {
      if ((await lstat(path)).isSymbolicLink()) throw Error('Unexpected symlink in Desktop source')
      return true
    }
  })
  for (const [path, target] of Object.entries(modules)) {
    const destination = resolve(project, 'src', target)
    await mkdir(dirname(destination), { recursive: true })
    await writeFile(destination, git('show', revision + ':' + path), { flag: 'wx' })
  }
  for (const file of ['LICENSE.txt', 'LICENSE_GPL.txt']) {
    await writeFile(resolve(output, file), git('show', revision + ':' + file))
  }
  for (const [name, path] of Object.entries({
    angular: '@angular/core/LICENSE', rxjs: 'rxjs/LICENSE.txt', tslib: 'tslib/LICENSE.txt',
  })) {
    await copyFile(resolve(project, 'node_modules', path), resolve(output, 'LICENSE_' + name + '.txt'))
  }
  const build = (entry, name, flags = []) => {
    execFileSync(process.execPath, ['node_modules/angular-nona-compat/consumer-cli.mjs',
      '21', 'src', entry, resolve(output, name), '--workspace', '--compact', ...flags], { cwd: project, stdio: 'inherit' })
  }
  build('witness.ts', 'witness.js')
  build('main.ts', 'desktop.js')
  if (process.argv.includes('--elf')) build('main.ts', 'desktop', ['--elf'])
  await writeFile(resolve(output, 'upstream.json'), JSON.stringify({ revision, modules }, null, 2) + '\n')
  await copyFile(resolve(project, 'package-lock.json'), resolve(output, 'consumer-lock.json'))
}
