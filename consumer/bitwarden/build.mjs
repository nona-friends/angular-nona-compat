import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { nativePasskeySource, passkeyViews } from './passkey-adapter.mjs'
import { adaptViews } from './sdk/memory.mjs'

const revision = '6fdd01bf2bdcee11012e77942ebdff66062b3296'
const consumer = fileURLToPath(new URL('./', import.meta.url))
const root = resolve(consumer, '../..')
const checkout = resolve(process.argv[2] ?? '../bitwarden-upstream')
const npm = process.env.npm_execpath
const formOnly = process.argv[3] === '--form-only'
if (!npm || process.argv.length > 4 || (process.argv[3] && !formOnly && process.argv[3] !== '--elf')) {
  throw Error('Use npm run build:bitwarden -- <checkout> [--elf | --form-only]')
}
const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { maxBuffer: 16 * 1024 * 1024 })
if (git('rev-parse', 'HEAD').toString().trim() !== revision) {
  throw Error('Expected bitwarden/clients at ' + revision)
}

const modules = {
  'libs/tools/generator/extensions/history/src/generated-credential.ts': 'upstream/generator/generated-credential.ts',
  'libs/tools/generator/components/src/credential-generator-history.component.html':
    'upstream/generator/credential-generator-history.component.html',
  'apps/desktop/src/app/components/avatar.component.ts': 'upstream/avatar/initials.ts',
  'libs/common/src/platform/misc/utils.ts': 'upstream/avatar/colors.ts',
  'apps/desktop/src/locales/en/messages.json': 'upstream/locales/en.ts',
  'apps/desktop/src/locales/ru/messages.json': 'upstream/locales/ru.ts',
  'apps/desktop/src/app/accounts/settings/general/appearance-settings-section.component.ts': 'upstream/settings/general/appearance.ts',
  'libs/common/src/platform/services/translation.service.ts': 'upstream/common/platform/services/translation.service.ts',
  'apps/desktop/src/app/tools/export/export-desktop.component.ts': 'upstream/export/export-desktop.component.ts',
  'apps/desktop/src/app/tools/export/export-desktop.component.html': 'upstream/export/export-desktop.component.html',
  'apps/desktop/src/app/components/verify-native-messaging-dialog.component.ts':
    'upstream/messaging/verify-native-messaging-dialog.component.ts',
  'apps/desktop/src/app/components/verify-native-messaging-dialog.component.html':
    'upstream/messaging/verify-native-messaging-dialog.component.html',
  'apps/desktop/src/autofill/components/approve-ssh-request.ts': 'upstream/ssh/approve-ssh-request.ts',
  'apps/desktop/src/autofill/components/approve-ssh-request.html': 'upstream/ssh/approve-ssh-request.html',
  'apps/desktop/src/auth/device-management/device-management-dialog.component.ts':
    'upstream/devices/device-management-dialog.component.ts',
  'apps/desktop/src/auth/device-management/device-management-dialog.component.html':
    'upstream/devices/device-management-dialog.component.html',
  'apps/desktop/src/auth/password-management/change-password-dialog.component.ts':
    'upstream/change-password/change-password-dialog.component.ts',
  'apps/desktop/src/auth/password-management/change-password-dialog.component.html':
    'upstream/change-password/change-password-dialog.component.html',
  'libs/auth/src/angular/validators/compare-inputs.validator.ts': 'upstream/change-password/compare-inputs.validator.ts',
  'libs/auth/src/angular/input-password/input-password.component.ts': 'upstream/change-password/input-password-flow.ts',
  'libs/tools/export-vault-ui/src/enums/encrypted-export-type.enum.ts': 'upstream/export/encrypted-export-type.enum.ts',
  'apps/desktop/src/app/layout/desktop-side-nav.component.html': 'upstream/layout/desktop-side-nav.component.html',
  'apps/desktop/src/app/layout/header/desktop-header.component.html': 'upstream/layout/header/desktop-header.component.html',
  'libs/unlock/src/unlock-method.enum.ts': 'upstream/unlock-method.enum.ts',
  'libs/common/src/vault/enums/cipher-type.ts': 'upstream/common/cipher-type.ts',
  'libs/common/src/platform/misc/wordlist.ts': 'upstream/common/wordlist.ts',
  'libs/common/src/tools/models/send-deletion-date-preset.ts': 'upstream/common/send-deletion-date-preset.ts',
  'libs/common/src/tools/util.ts': 'upstream/common/tools/util.ts',
  'libs/common/src/vault/enums/field-type.enum.ts': 'upstream/common/enums/field-type.enum.ts',
  'libs/common/src/vault/enums/cipher-reprompt-type.ts': 'upstream/common/enums/cipher-reprompt-type.ts',
  'libs/common/src/vault/enums/linked-id-type.enum.ts': 'upstream/common/enums/linked-id-type.enum.ts',
  'libs/common/src/vault/types/union-of-values.ts': 'upstream/common/types/union-of-values.ts',
  'libs/importer/src/services/import-api.service.ts': 'upstream/importer/services/import-api.service.ts',
  // The service implements this contract only at type-check time. The original
  // abstract class declares two function properties without initializers.
  'libs/importer/src/services/import-api.service.abstraction.ts': 'upstream/importer/services/import-api.service.abstraction.d.ts',
  'libs/vault/src/utils/vault-filter-predicates.ts': 'upstream/vault/utils/vault-filter-predicates.ts',
  'libs/vault/src/services/copy-cipher-field.service.ts': 'upstream/vault/copy-fields.ts',
  'libs/vault/src/pipes/credit-card-number.pipe.ts': 'upstream/vault/pipes/credit-card-number.pipe.ts',
  'libs/vault/src/directives/remount-on.directive.ts': 'upstream/vault/directives/remount-on.directive.ts',
  'libs/angular/src/platform/pipes/ellipsis.pipe.ts': 'upstream/angular/ellipsis.pipe.ts',
  'libs/angular/src/pipes/pluralize.pipe.ts': 'upstream/angular/pluralize.pipe.ts',
  'libs/angular/src/auth/constants/auth-route.constant.ts': 'upstream/angular/auth-route.constant.ts',
  'libs/ui/common/src/di/safe-injection-token.ts': 'upstream/ui-common/safe-injection-token.ts',
  'libs/ui/common/src/i18n.pipe.ts': 'upstream/ui-common/i18n.pipe.ts',
  'libs/common/src/auth/models/request/password-hint.request.ts': 'upstream/common/password-hint.request.ts',
}
for (const name of passkeyViews) {
  for (const extension of ['ts', 'html']) {
    const file = 'fido2-' + name + '.component.' + extension
    modules['apps/desktop/src/autofill/modal/credentials/' + file] = 'upstream/passkeys/' + file
  }
}
for (const file of ['device-management.component.ts', 'device-management-item-group.component.ts',
  'device-management-item-group.component.html', 'utils/device-sort.utils.ts',
  'utils/get-device-last-activity-date-i18n-key.func.ts']) {
  modules['libs/angular/src/auth/device-management/' + file] = 'upstream/devices/' + file
}
for (const file of ['models/response/base.response.ts', 'models/response/list.response.ts',
  'enums/device-type.enum.ts', 'auth/abstractions/devices/responses/device.response.ts',
  'platform/services/config/config-api.service.ts',
  'platform/abstractions/i18n.service.ts', 'platform/abstractions/translation.service.ts',
  'platform/abstractions/config/config-api.service.abstraction.ts', 'platform/models/response/server-config.response.ts',
  'platform/models/domain/server-settings.ts', 'platform/services/default-server-settings.service.ts']) {
  modules['libs/common/src/' + file] = 'upstream/common/' + file
}
for (const file of ['register-send-verification-email.request.ts', 'register-start-open-org-invite.request.ts',
  'open-org-invite.request.ts']) {
  modules['libs/common/src/auth/models/request/registration/' + file] = 'upstream/registration/' + file
}
for (const file of ['definitions/setting-definition.ts', 'definitions/settings-state.service.ts',
  'settings-pages.ts', 'settings-nav.component.html',
  'shared/settings-select-card.component.ts', 'shared/settings-select-card.component.html',
  'search/settings-search-entry.ts', 'search/search-settings.ts']) {
  modules['apps/desktop/src/app/accounts/settings/' + file] = 'upstream/settings/' + file
}
for (const file of ['import-ciphers.request.ts', 'import-organization-ciphers.request.ts', 'kvp.request.ts']) {
  modules['libs/common/src/models/request/' + file] = 'upstream/common/models/request/' + file
}
for (const file of ['enums/authentication-status.ts', 'account-switcher/default-account-switcher.service.ts',
  'models/response/identity-device-verification.response.ts',
  'enums/two-factor-provider-type.ts', 'models/response/identity-two-factor.response.ts',
  'models/response/master-password-policy.response.ts', 'models/request/identity-token/token-two-factor.request.ts',
  'account-switcher/account-switcher.service.ts', 'account-switcher/account-switcher-entries.type.ts',
  'account-switcher/account-switcher-entry.type.ts', 'account-switcher/active-account-resolution.type.ts']) {
  modules['libs/common/src/auth/' + file] = 'upstream/common/auth/' + file
}
for (const file of ['new-device-verification.component.html', 'new-device-verification-component.service.ts',
  'default-new-device-verification-component.service.ts']) {
  modules['libs/auth/src/angular/new-device-verification/' + file] = 'upstream/new-device-verification/' + file
}
for (const file of ['data/default-passphrase-boundaries.ts', 'data/default-password-boundaries.ts',
  'engine/email-calculator.ts', 'engine/data.ts', 'engine/types.ts', 'metadata/data.ts']) {
  modules['libs/tools/generator/core/src/' + file] = 'upstream/generator/' + file
}
for (const file of ['components/import-source-select/picker-vendor-data.ts', 'models/import-options.ts',
  'models/import-upgrade-options.ts', 'metadata/data.ts', 'sdk/credential-kind.ts', 'services/item-type-counts.ts']) {
  modules['libs/importer/src/' + file] = 'upstream/importer/' + file
}
for (const file of ['layout/page.component.html', 'layout/page.component.ts', 'item/item-group.component.ts',
  'anon-layout/anon-layout.component.html',
  'form-field/field-container.directive.ts', 'form-field/error.component.ts',
  'card/card-content.component.ts']) {
  modules['libs/components/src/' + file] = 'upstream/components/' + file
}

// Keep the small Forms check independent of the SDK and the full Desktop build.
// The selected sources use exactly the same paths, templates and pins.
if (formOnly) {
  for (const [path, dest] of Object.entries(modules)) {
    if (!['upstream/ui-common/', 'upstream/components/anon-layout/', 'upstream/new-device-verification/', 'upstream/export/',
      'upstream/change-password/', 'upstream/common/platform/abstractions/i18n.service.ts',
      'upstream/common/platform/abstractions/translation.service.ts'].some(prefix => dest.startsWith(prefix))) {
      delete modules[path]
    }
  }
}
const output = resolve(root, formOnly ? 'out/bitwarden-form' : 'out/bitwarden')
await mkdir(output, { recursive: true })
for (const artifact of ['desktop', 'desktop.js', 'witness.js', 'form.js', 'upstream.json', 'consumer-lock.json', 'SHA256SUMS']) {
  await rm(resolve(output, artifact), { force: true })
}
const project = await mkdtemp(resolve(output, 'consumer-'))
try {
  await compile()
} finally {
  await rm(project, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
}

// Extract just the portable methods from the pinned classes, stopping at a
// method-level brace. Fail on moved or ambiguous declarations.
function avatarMethod(text, signature) {
  const start = text.indexOf(signature)
  const end = text.indexOf('\n  }', start)
  if (start < 0 || start !== text.lastIndexOf(signature) || end <= start) {
    throw Error('Review Desktop avatar method ' + signature)
  }
  return text.slice(start, end + 4) + '\n'
}

async function compile() {
  const runNpm = (args, cwd) => execFileSync(process.execPath, [npm, ...args], { cwd, encoding: 'utf8' })
  const release = process.env.NONA_COMPAT_ARCHIVE
  let filename, integrity
  if (release) {
    // Verify the exact bytes before npm sees a local package. Do not use a
    // fresh checkout pack as a fallback for an unavailable release.
    const bytes = await readFile(resolve(root, release))
    const digest = createHash('sha256').update(bytes).digest('hex')
    if (digest !== '0a93ed4a15830943aee6ae21d7f7f5049328b02765cf1ade0a32dedbadd6ed98') {
      throw Error('Expected the angular-nona-compat v0.2.0 release archive')
    }
    filename = 'angular-nona-compat-0.2.0.tgz'
    integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64')
    await writeFile(resolve(project, filename), bytes)
    console.log('Verified published compat v0.2.0', digest)
  } else {
    const [packed] = JSON.parse(runNpm(['pack', '--json', '--pack-destination', project], root))
    filename = packed.filename
    integrity = packed.integrity
  }
  const matrix = resolve(root, 'matrix/21')
  const manifest = JSON.parse(await readFile(resolve(matrix, 'package.json'), 'utf8'))
  // Take exact versions, tarball URLs and integrity hashes from both pinned projects.
  const lock = JSON.parse(await readFile(resolve(matrix, 'package-lock.json'), 'utf8'))
  const upstream = JSON.parse(git('show', revision + ':package-lock.json')).packages
  // The pinned Desktop uses a different Angular patch. Keep Common paired
  // with this installed consumer's Core for the original NgTemplateOutlet.
  const angular = manifest.dependencies['@angular/core']
  if (angular !== '21.2.27' || lock.packages['node_modules/@angular/common']) throw Error('Review Common pin')
  manifest.dependencies['@angular/common'] = angular
  lock.packages[''].dependencies['@angular/common'] = angular
  lock.packages['node_modules/@angular/common'] = {
    version: angular,
    resolved: 'https://registry.npmjs.org/@angular/common/-/common-21.2.27.tgz',
    integrity: 'sha512-g6EsiwhlLlXdReCj4lsgqaDMtpJSbPm1TljTdBSgzrwbejJr+3nbsq3Rw4XT5GO7kLPm8BDb0wTI7WAc0UYm0A==',
    license: 'MIT', dependencies: { tslib: '^2.3.0' },
    peerDependencies: { rxjs: '^6.5.3 || ^7.4.0', '@angular/core': angular },
    engines: { node: '^20.19.0 || ^22.12.0 || >=24.0.0' },
  }
  // Forms declares a platform-browser peer. Pin that package for npm
  // resolution only. Both entry points reject any linked browser module.
  const browser = '@angular/platform-browser'
  const forms = '@angular/forms'
  const common = lock.packages['node_modules/@angular/common']
  for (const name of [browser, forms]) {
    if (lock.packages['node_modules/' + name]) throw Error('Review Forms pin')
  }
  manifest.devDependencies[browser] = angular
  lock.packages[''].devDependencies[browser] = angular
  lock.packages['node_modules/' + browser] = {
    version: angular, resolved: 'https://registry.npmjs.org/@angular/platform-browser/-/platform-browser-21.2.27.tgz',
    integrity: 'sha512-SqZI13zQ4eWrbRK5auhhXXBwlODKZ3B2e7tSYIEWFAFMdbWz6zYZlO8fRTY6euRwANtWsw5Y9IUm+mGTA3xoOQ==',
    license: 'MIT', dependencies: common.dependencies, engines: common.engines,
    peerDependencies: { '@angular/animations': angular, '@angular/core': angular, '@angular/common': angular },
    peerDependenciesMeta: { '@angular/animations': {optional: true} },
  }
  manifest.dependencies[forms] = angular
  lock.packages[''].dependencies[forms] = angular
  lock.packages['node_modules/' + forms] = {
    version: angular, resolved: 'https://registry.npmjs.org/@angular/forms/-/forms-21.2.27.tgz',
    integrity: 'sha512-6WujwwHR9KEZGp0eUyv/FXP2Ep03IDRF8g6npL60Omix5vYM+EUZFYJIvOhDDuCty95Nlu3QKex2XGYKwZinGA==',
    license: 'MIT', dependencies: { tslib: '^2.3.0', '@standard-schema/spec': '^1.0.0' }, engines: common.engines,
    peerDependencies: { ...common.peerDependencies, '@angular/common': angular, [browser]: angular },
  }
  const spec = 'node_modules/@standard-schema/spec'
  if (upstream[spec]?.version !== '1.1.0' || !upstream[spec].integrity || lock.packages[spec]) throw Error('Review schema pin')
  lock.packages[spec] = upstream[spec]
  const sdk = 'node_modules/@bitwarden/sdk-internal'
  const dependencies = formOnly ? {} : {
    '@bitwarden/sdk-internal': '0.2.0-main.1389',
    '@noble/hashes': '1.8.0',
    lunr: '2.3.9', '@types/lunr': '2.3.7',
    papaparse: '5.7.0', '@types/papaparse': '5.5.2',
  }
  const packages = Object.keys(dependencies).map(name => 'node_modules/' + name)
  if (!formOnly) packages.push(sdk + '/node_modules/type-fest', 'node_modules/tagged-tag',
    'node_modules/@types/node', 'node_modules/@types/node/node_modules/undici-types')
  for (const name of packages) {
    if (!upstream[name].integrity || lock.packages[name]) throw Error('Cannot pin ' + name)
    lock.packages[name] = upstream[name]
  }
  for (const [name, version] of Object.entries(dependencies)) {
    if (upstream['node_modules/' + name].version !== version) throw Error('Unexpected version of ' + name)
    const section = name.startsWith('@types/') ? 'devDependencies' : 'dependencies'
    manifest[section][name] = version
    lock.packages[''][section][name] = version
  }
  manifest.dependencies['angular-nona-compat'] = 'file:./' + filename
  await writeFile(resolve(project, 'package.json'), JSON.stringify(manifest))
  await writeFile(resolve(project, 'package-lock.json'), JSON.stringify(lock))
  runNpm(['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--offline'], project)
  const installedLock = JSON.parse(await readFile(resolve(project, 'package-lock.json'), 'utf8'))
  const compat = installedLock.packages['node_modules/angular-nona-compat']
  if (!integrity || compat?.integrity !== integrity || (release && compat.version !== '0.2.0')) {
    throw Error('Consumer lock does not describe the selected compat archive')
  }
  runNpm(['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'], project)
  if (formOnly) {
    const src = resolve(project, 'src')
    await mkdir(src)
    for (const file of ['tsconfig.json', 'ui-common.ts', 'auth-layout.ts', 'authenticator.ts',
      'authenticator.html', 'device-verification.ts', 'export-dialog.ts', 'export-form.ts', 'native-text.ts',
      'dialog-controls.ts', 'change-form.ts', 'change-form.html', 'change-dialog.ts']) {
      const path = resolve(consumer, 'src', file)
      if (!(await lstat(path)).isFile()) throw Error('Expected a Desktop source file')
      await copyFile(path, resolve(src, file))
    }
    // The same dialog controls serve this entry. Omit the settings-only imports.
    await writeFile(resolve(src, 'native-components.ts'), "export * from './dialog-controls.js';\n")
    await copyFile(resolve(consumer, 'form-host.ts'), resolve(src, 'form-host.ts'))
  } else {
    const installed = resolve(project, sdk)
    await adaptViews(installed, true)
    // Use the upstream standalone parser. The main entry also imports Node's streams.
    const papaPath = resolve(project, 'node_modules/papaparse/package.json')
    const papa = JSON.parse(await readFile(papaPath, 'utf8'))
    if (papa.browser !== 'papaparse.min.js') throw Error('Unexpected standalone CSV parser')
    await writeFile(papaPath, JSON.stringify({ ...papa, main: papa.browser }))
    await copyFile(resolve(installed, 'LICENSE'), resolve(output, 'LICENSE_sdk.txt'))
    await copyFile(resolve(installed, 'VERSION'), resolve(output, 'sdk-revision.txt'))
    await cp(resolve(consumer, 'src'), resolve(project, 'src'), {
      recursive: true,
      async filter(path) {
        if ((await lstat(path)).isSymbolicLink()) throw Error('Unexpected symlink in Desktop source')
        return true
      }
    })
  }
  for (const [path, target] of Object.entries(modules)) {
    const destination = resolve(project, 'src', target)
    await mkdir(dirname(destination), { recursive: true })
    let source = git('show', revision + ':' + path)
    if (target === 'upstream/messaging/verify-native-messaging-dialog.component.html') {
      // GTK exposes the complete projected span as the accessible heading.
      // Keep the translation and punctuation, omit only HTML indentation.
      const html = source.toString('utf8')
      const caption = '{{ "verifyNativeMessagingConnectionTitle" | i18n: data.applicationName }}:'
      const before = '<span bitDialogTitle>\n    ' + caption + '\n  </span>'
      if (html.split(before).length !== 2) throw Error('Review Desktop connection heading')
      source = '<!-- Modified for Nona on 2026-12-27. Whitespace around the projected title. -->\n' +
        html.replace(before, '<span bitDialogTitle>' + caption + '</span>')
    }
    if (target.startsWith('upstream/passkeys/') && target.endsWith('.ts')) {
      source = nativePasskeySource(target, source.toString('utf8'))
    }
    if (target === 'upstream/generator/generated-credential.ts') {
      // Resolve the two type-only references against the pinned serialiser
      // and algorithm metadata. Keep construction and JSON conversion intact.
      const original = source.toString('utf8')
      const marker = '/** A credential generation result */'
      if (!original.includes(marker) || !original.includes('jsonValue: Jsonify<GeneratedCredential>') ||
          !original.includes('readonly algorithm?: string')) throw Error('Review generator history format')
      source = '// Bitwarden GPL-3.0. Modified for Nona on 2026-12-27. Type dependencies only.\n' +
        'type CredentialType = keyof typeof import("./metadata/data.js").Type;\n' +
        original.slice(original.indexOf(marker)).replace('Jsonify<GeneratedCredential>', 'ReturnType<GeneratedCredential["toJSON"]>')
    }
    if (target === 'upstream/avatar/initials.ts') {
      // Local aliases contain no spaces or emoji. Retain Desktop's original
      // single-word fallback without importing its image renderer.
      const text = source.toString('utf8')
      const letters = avatarMethod(text, '  private getFirstLetters(')
      const substring = avatarMethod(text, '  private unicodeSafeSubstring(')
      const start = text.indexOf('    const upperCaseText = this.text?.toUpperCase() ?? "";')
      const end = text.indexOf('    // If the chars contain an emoji,', start)
      const choose = text.slice(start, end)
      if (start < 0 || end <= start || !text.includes('private svgCharCount = 2;') ||
          !choose.includes('this.getFirstLetters(upperCaseText, this.svgCharCount)') ||
          !choose.includes('this.unicodeSafeSubstring(upperCaseText, this.svgCharCount)') ||
          !letters.includes('return null;') || !substring.includes('str.match(/./gu)') ||
          !text.includes('Utils.stringToColor(this.id.toString())') ||
          !text.includes('Utils.pickTextColorBasedOnBgColor(color, 135, true)')) {
        throw Error('Review Desktop avatar initials and contrast')
      }
      source = '// Bitwarden GPL-3.0. Modified for Nona on 2026-12-26. Initials for local aliases only.\n' +
        'export class DesktopInitials {\n  static readonly contrastThreshold = 135;\n' +
        '  static from(text: string) {\n    let chars: string | null;\n' +
        choose.replace('this.text?', 'text?').replaceAll('this.svgCharCount', '2') +
        '    return chars;\n  }\n' +
        letters.replace('private ', 'private static ').replace('): string {', '): string | null {') +
        substring.replace('private ', 'private static ') + '}\n'
    }
    if (target === 'upstream/avatar/colors.ts') {
      const text = source.toString('utf8')
      const contrast = avatarMethod(text, '  static pickTextColorBasedOnBgColor(')
        .replace(', svgTextFill = false', '')
        .replace('svgTextFill ? "black" : "black !important"', '"#000000"')
        .replace('svgTextFill ? "white" : "white !important"', '"#FFFFFF"')
      const color = avatarMethod(text, '  static stringToColor(')
      if (contrast.includes('svgTextFill') || !contrast.includes('> threshold ? blackColor : whiteColor;') ||
          !contrast.includes('"#000000"') || !contrast.includes('"#FFFFFF"') ||
          !color.includes('str.charCodeAt(i)') || !color.includes('return color;')) {
        throw Error('Review Desktop avatar colors')
      }
      source = '// Bitwarden GPL-3.0. Modified for Nona on 2026-12-26. Return native hex text colors.\n' +
        'export class AvatarColors {\n' + contrast + color + '}\n'
    }
    if (target === 'upstream/angular/ellipsis.pipe.ts') {
      // GTK receives UTF-8 labels. A UTF-16 cut inside a surrogate pair
      // would make the Angular value impossible to submit without loss.
      const text = source.toString('utf8')
      const cut = 'return value.substring(0, limit) + ellipsis;'
      if (text.split(cut).length !== 2) throw Error('Review Desktop caption truncation')
      source = '// Modified for Nona on 2026-12-26. Preserve UTF-16 pairs at the cutoff.\n' +
        text.replace(cut, 'const last = value.charCodeAt(limit - 1);\n' +
          '    if (last >= 0xd800 && last <= 0xdbff) limit--;\n    ' + cut)
    }
    if (target === 'upstream/ssh/approve-ssh-request.ts') {
      // Preserve the request fields, namespace choice, form and submit handler.
      // The native screen consumes open()'s data instead of spawning an overlay.
      const text = source.toString('utf8')
      const contract = text.indexOf('export interface ApproveSshRequestParams {')
      const end = text.indexOf('\n}', contract)
      const form = text.indexOf('  approveSshRequestForm = this.formBuilder.group({});')
      const constructor = text.indexOf('  constructor(', form)
      const open = text.indexOf('  static open(\n    dialogService: DialogService,\n')
      const launch = text.indexOf('    return dialogService.open<boolean, ApproveSshRequestParams>(ApproveSshRequestComponent, {\n      data: {', open)
      const close = text.indexOf('      },\n    });\n  }', launch)
      const submit = text.indexOf('  submit = async () => {', close)
      if (contract < 0 || end <= contract || form <= end || constructor <= form || open <= constructor ||
          launch <= open || close <= launch || submit <= close ||
          !text.includes('templateUrl: "approve-ssh-request.html"') ||
          !text.slice(open, launch).includes('if (namespace === "git")') ||
          !text.slice(launch, close).includes('action: actioni18nKey,') ||
          !text.slice(submit).includes('await this.dialogRef.close(true);')) {
        throw Error('Review Desktop SSH approval form and action')
      }
      source = '// Bitwarden GPL-3.0. Modified for Nona on 2026-12-26. Native dialog binding and inline request data.\n' +
        'import { inject } from "@angular/core";\nimport { FormBuilder } from "@angular/forms";\n' +
        text.slice(contract, end + 2) + '\nexport abstract class SshRequestForm {\n' +
        '  private readonly formBuilder = inject(FormBuilder);\n' +
        '  protected abstract readonly dialogRef: { close(allowed: boolean): void };\n' +
        text.slice(form, constructor) +
        text.slice(open, launch).replace('    dialogService: DialogService,\n', '')
          .replace('  ) {', '  ): ApproveSshRequestParams {') +
        '    return ' + text.slice(text.indexOf('data: {', launch) + 'data: '.length, close) +
        '    };\n  }\n\n' + text.slice(submit)
    }
    if (target === 'upstream/devices/device-management.component.ts') {
      // Keep the exact data contract for the shared item list and sorting
      // functions. The message bus and login approval dialog are unavailable.
      const text = source.toString('utf8')
      const start = text.indexOf('export interface DeviceDisplayData {')
      const end = text.indexOf('\n}', start)
      if (start < 0 || end <= start || !text.slice(start, end).includes('recentlyActiveText: string;')) {
        throw Error('Review device display fields')
      }
      source = '// Modified for Nona on 2026-12-26. Display interface only.\n' +
        'import type { DevicePendingAuthRequest } from "@bitwarden/common/auth/abstractions/devices/responses/device.response";\n' +
        text.slice(start, end + 2) + '\n'
    }
    if (target === 'upstream/change-password/input-password-flow.ts') {
      const text = source.toString('utf8')
      const start = text.indexOf('export enum InputPasswordFlow {')
      const end = text.indexOf('interface InputPasswordForm {')
      const flow = text.slice(start, end)
      if (start < 0 || end <= start || !flow.trimEnd().endsWith('}') ||
          flow.split('  ChangePassword,').length !== 2) throw Error('Review Desktop password flow')
      source = '// Modified for Nona on 2026-12-26. Only the original flow enum is used.\n' + flow
    }
    if (path.startsWith('apps/desktop/src/locales/')) {
      // Ship only the labels actually used by the native shell. The original
      // service parses these message objects without a filesystem or web loader.
      const keys = [
        'default', 'language', 'general', 'security', 'settings', 'clearSearch', 'searchVault', 'cancel',
        'vault', 'allItems', 'favorites', 'archiveNoun', 'trash', 'generator', 'folders', 'lockVault',
        'myItemsV2', 'allVaultItems', 'changeMasterPassword',
        'yes', 'no', 'verifyNativeMessagingConnectionTitle', 'verifyNativeMessagingConnectionDesc',
        'verifyNativeMessagingConnectionWarning',
        'appLogoLabel', 'passkeyLogin2', 'noPasskeysFoundForThisApplication', 'savePasskey',
        'passkeyAlreadyExists', 'applicationDoesNotSupportDuplicates', 'passkeyNotAllowedForBitwardenVault',
        'passkeyNotAllowedForBitwardenVaultDesc',
        'sshkeyApprovalTitle', 'sshkeyApprovalMessageInfix', 'sshkeyApprovalMessageSuffix',
        'agentForwardingWarningTitle', 'agentForwardingWarningText', 'unknownApplication',
        'sshActionLogin', 'sshActionGitSign', 'sshActionSign', 'authorize', 'deny',
        'devices', 'desktop', 'firstLogin', 'currentSession', 'requestPending', 'trusted', 'recentlyActive',
        'recentlyActiveToday', 'recentlyActivePast7Days', 'recentlyActivePast14Days',
        'recentlyActivePast30Days', 'recentlyActiveOver30Days', 'close',
        'yourVaultIsLockedV2', 'switchAccount', 'importData', 'syncNow', 'sharedFolders', 'unlockWithPin',
        'required', 'inputRequired', 'next', 'send', 'oneMinute', 'fiveMinutes', 'fifteenMinutes',
        'thirtyMinutes', 'oneHour', 'fourHours', 'custom', 'allVaults', 'myVault', 'sharedFolder',
        'favorite', 'unfavorite', 'restore', 'noMatchingItems', 'typeLogin', 'typeSecureNote', 'typeCard',
        'typeIdentity', 'typeSshKey', 'typePassport', 'typeBankAccount',
      ]
      const catalog = JSON.parse(source)
      const labels = Object.fromEntries(keys.map(key => {
        const item = catalog[key]
        if (key === 'passkeyNotAllowedForBitwardenVault') {
          if (item?.placeholders?.domain?.content !== '$1' || Object.keys(item.placeholders).length !== 1 ||
              item.message.split('$DOMAIN$').length !== 2) throw Error('Review Desktop passkey warning')
          return [key, item]
        }
        if (key === 'verifyNativeMessagingConnectionTitle') {
          if (item?.placeholders?.appid?.content !== '$1' || Object.keys(item.placeholders).length !== 1 ||
              item.message.split('$APPID$').length !== 2) throw Error('Review Desktop connection title')
          return [key, item]
        }
        if (!item?.message || typeof item.message !== 'string' || item.placeholders) {
          throw Error('Review Desktop translation ' + key + ' in ' + path)
        }
        return [key, {message: item.message}]
      }))
      source = '// Modified for Nona on 2026-12-27. Selected Desktop messages.\n' +
        'export const labels = ' + JSON.stringify(labels, null, 2) + ' as const;\n'
    }
    if (!formOnly && path.endsWith('/translation.service.ts')) {
      const text = source.toString('utf8')
      if (text.split('collator: Intl.Collator;').length !== 2) throw Error('Review collator declaration')
      // The original service already handles an absent Intl.Collator with null.
      source = '// Modified for strict initializers and null checking on 2026-12-26.\n' +
        text.replace('collator: Intl.Collator;', 'collator: Intl.Collator | null' +
          (path.includes('/abstractions/') ? ';' : ' = null;'))
          .replace('protected inited: boolean;', 'protected inited?: boolean;')
    }
    if (target === 'upstream/settings/general/appearance.ts') {
      const text = source.toString('utf8')
      const start = text.indexOf('export const APPEARANCE_SETTINGS =')
      const end = text.indexOf('/** The Appearance section:')
      const settings = text.slice(start, end)
      if (start < 0 || end <= start || settings.split('id: "language"').length !== 2) {
        throw Error('Review Desktop appearance settings')
      }
      source = '// Modified for Nona on 2026-12-26. Keep the declarations without the IPC services.\n' +
        'import type { SettingDeclaration } from "../definitions/setting-definition";\n' + settings
    }
    if (path === 'libs/vault/src/services/copy-cipher-field.service.ts') {
      // Keep the original action types and protection table. Desktop's event
      // reporting service and browser clipboard implementation stay outside.
      const text = source.toString('utf8')
      const start = text.indexOf('export type CopyAction =')
      const end = text.indexOf('@Injectable({')
      const segment = text.slice(start, end)
      if (start < 0 || end <= start || segment.split('const CopyActions:').length !== 2 ||
          segment.split('event: EventType.').length !== 11) throw Error('Review copy action metadata')
      source = '// Modified for Nona on 2026-12-26. Export field metadata without event reporting.\n' +
        segment.replace('event?: EventType;', '').replace(/event: EventType\.\w+,?/g, '')
          .replace('const CopyActions:', 'export const CopyActions:')
      if (source.includes('EventType')) throw Error('Unexpected copy event dependency')
    }
    if (path === 'libs/common/src/models/response/base.response.ts') {
      // The upstream file opts out of strict null checks. Preserve its runtime
      // and make the local annotation describe its existing initializer.
      const before = 'let otherCasePropertyName: string = null;'
      const text = source.toString('utf8')
      if (text.split(before).length !== 2) throw Error('Unexpected response base class')
      source = '// Modified for strict null checking on 2026-12-26.\n' +
        text.replace(before, 'let otherCasePropertyName: string | null = null;')
    }
    if (path === 'libs/common/src/auth/models/request/identity-token/token-two-factor.request.ts') {
      const text = source.toString('utf8')
      if (text.split(' = null,').length !== 3) throw Error('Unexpected two-factor request')
      source = '// Modified for strict null checking on 2026-12-26.\n' +
        text.replaceAll(' = null,', ' | null = null,')
    }
    if (path === 'libs/tools/generator/core/src/engine/email-calculator.ts') {
      // The pinned expression has named groups. TypeScript declares groups
      // optional for all expressions. This assertion disappears during compilation.
      const text = source.toString('utf8')
      if (text.split('parsed.groups.').length !== 4) throw Error('Unexpected email parser')
      source = '// Modified for strict group typing on 2026-12-26.\n' +
        text.replaceAll('parsed.groups.', 'parsed.groups!.')
    }
    await writeFile(destination, source, { flag: 'wx' })
  }
  for (const file of ['LICENSE.txt', 'LICENSE_GPL.txt']) {
    await writeFile(resolve(output, file), git('show', revision + ':' + file))
  }
  for (const [name, path] of Object.entries({
    angular: '@angular/core/LICENSE', angular_common: '@angular/common/LICENSE',
    angular_forms: '@angular/forms/LICENSE',
    rxjs: 'rxjs/LICENSE.txt', tslib: 'tslib/LICENSE.txt',
    ...(formOnly ? {} : { noble_hashes: '@noble/hashes/LICENSE', lunr: 'lunr/LICENSE', papaparse: 'papaparse/LICENSE' }),
  })) {
    await copyFile(resolve(project, 'node_modules', path), resolve(output, 'LICENSE_' + name + '.txt'))
  }
  const build = (entry, name, flags = []) => {
    execFileSync(process.execPath, ['node_modules/angular-nona-compat/consumer-cli.mjs',
      '21', 'src', entry, resolve(output, name), '--workspace', '--compact', '--no-platform-browser', ...flags],
    { cwd: project, stdio: 'inherit' })
  }
  if (formOnly) build('form-host.ts', 'form.js')
  else {
    build('witness.ts', 'witness.js')
    build('main.ts', 'desktop.js')
    if (process.argv[3] === '--elf') build('main.ts', 'desktop', ['--elf'])
  }
  await writeFile(resolve(output, 'upstream.json'), JSON.stringify({ revision, modules }, null, 2) + '\n')
  await copyFile(resolve(project, 'package-lock.json'), resolve(output, 'consumer-lock.json'))
}
