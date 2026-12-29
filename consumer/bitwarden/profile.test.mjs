import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { readFile } from 'node:fs/promises'
import { mkdtempSync, readFileSync, statSync, rmSync, readdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { createTestGui } from '../../test-gui.mjs'
import { exerciseBackupData } from './backup-data.test.mjs'
import { exerciseGeneratorHistory } from './generator-history.test.mjs'
import { exerciseSwitcher } from './switcher.test.mjs'
import { exercisePin } from './pin.test.mjs'
import { exercisePasswordChange } from './change-password.test.mjs'
import { exerciseProtectedCopy } from './copy.test.mjs'
import { checkSsh, exerciseSshRestore, generateSsh, sealedSsh } from './ssh-generation.test.mjs'

const bundle = await readFile(new URL('../../out/bitwarden/witness.js', import.meta.url), 'utf8')
const directory = process.platform === 'linux' ? mkdtempSync('/tmp/nona-profile-') : undefined
const alias = 'team-test'
const secret = 'isolated fixture only 42'
const doc = 'Закрытый блокнот'
const file = directory + '/nona-bitwarden-test-v1-' + alias + '.enc'
async function launch() {
  const { gui, all, close, shortcut, clipboard } = createTestGui()
  let inactivity
  const trace = []
  const observeCreate = !!directory && process.argv[2] === '--history'
  const context = {
    testGui: gui, WebAssembly: undefined, TextEncoder, TextDecoder,
    performance, crypto: { getRandomValues: array => globalThis.crypto.getRandomValues(array) },
    queueMicrotask,
    setTimeout(fn, delay, ...args) {
      if (delay !== 300000) return setTimeout(fn, delay, ...args)
      return inactivity = { fn }
    },
    clearTimeout(handle) {
      if (handle && handle === inactivity) inactivity = undefined
      else clearTimeout(handle)
    },
    console: {
      log(line) {
        if (line === 'closed') return
        assert.ok(observeCreate && ['profile-init', 'profile-initialized', 'profile-saved', 'profile-failed'].includes(line))
        trace.push(line)
      },
      error() { throw Error('Unexpected error log') },
    },
    process: { platform: process.platform, geteuid: process.geteuid, env: {
        NONA_BITWARDEN_TEST_DIR: directory,
        NONA_BITWARDEN_TEST_PROFILE_TRACE: observeCreate ? '1' : undefined,
      },
      getBuiltinModule(name) { assert.equal(name, 'node:fs'); return process.getBuiltinModule(name) } },
  }
  runInNewContext(bundle, context)
  const client = await context.desktopReady
  const find = (kind, name) => all(kind).find(node => node.props.accessibleName === name)
  const dispatch = async (kind, name, event, value) => {
    const node = find(kind, name)
    assert.ok(node, 'Missing ' + name)
    assert.notEqual(node.props.enabled, false, 'Disabled ' + name)
    node.events.get(event)(value)
    await client.instance.settled()
    await client.applied()
  }
  const click = name => dispatch('button', name, 'activate', {})
  const enter = (name, text, kind = 'password') => dispatch(kind, name, 'input', {text})
  const unlock = async value => { await enter('Test password', value); await click('Unlock') }
  const verify = async value => { await enter('Test password', value); await click('Verify password') }
  const select = async (name, label) => {
    const option = find('dropdown', name).props.items.find(row => row.label === label)
    assert.ok(option)
    await dispatch('dropdown', name, 'change', { selectedId: option.id })
  }
  const locked = () => {
    assert.ok(find('button', 'Unlock'))
    assert.equal(client.instance.authPage()?.route, 'lock')
    assert.ok(find('text', 'Your vault is locked'))
    assert.ok(all('text').some(node => node.props.text === 'Accessing offline.example.invalid'))
    assert.equal(client.instance.items().length, 0)
    assert.equal(client.instance.folders().length, 0)
    assert.ok(client.instance.selected() === null, 'Selected item survived lock')
    assert.equal(client.instance.visible().length, 0)
    assert.equal(client.instance.query(), '')
    assert.ok(client.instance.preview() === null, 'Import preview survived lock')
    assert.equal(client.instance.importFormat(), null)
    assert.equal(client.instance.files().length, 0)
    assert.equal(client.instance.verifiedAction, undefined)
    assert.equal(client.instance.copyRequest(), null)
    assert.equal(client.instance.copyMenu(), null)
    assert.equal(find('password', 'Test password').props.text.length, 0)
    assert.equal(all('textview').length, 0)
    assert.ok(!find('button', doc))
  }
  const idle = async () => {
    assert.ok(inactivity, 'Missing inactivity timer')
    inactivity.fn()
    await client.instance.settled()
    await client.applied()
  }
  return { trace, close, click, enter, find, all, unlock, locked, client, idle, verify, select, dispatch, shortcut, clipboard,
    prepareBackup: context.prepareBackup, profileMenu: context.profileMenu }
}

let ui = await launch()
async function runProfile() {
  exerciseBackupData(ui.prepareBackup)
  console.log('PASS personal backup schema, field limits, folder mapping and malformed data')
  await ui.click('Create test profile')
  await ui.enter('Profile alias', '../bad', 'entry')
  await ui.enter('Test password', secret)
  await ui.enter('Confirm test password', secret)
  assert.equal(ui.find('button', 'Create profile').props.enabled, false)
  await ui.enter('Profile alias', alias, 'entry')
  if (directory && process.argv[2] === '--history') {
    const storage = ui.client.instance.storage
    const read = storage.read
    let attempts = 0
    storage.read = () => { attempts++; throw Error('Synthetic profile read refusal') }
    try { await ui.click('Create profile') }
    finally { storage.read = read }
    assert.equal(attempts, 1)
    assert.deepEqual(ui.trace.splice(0), ['profile-failed'])
    assert.ok(!ui.find('button', 'Lock vault') && storage.read(alias) === null)
    await ui.enter('Test password', secret)
    await ui.enter('Confirm test password', secret)
  }
  await ui.click('Create profile')
  assert.ok(ui.find('button', 'Lock vault'), 'Failed to open the new SDK profile')
  console.log('PASS SDK local account created')
  if (process.argv[2] === '--connection') {
    const vault = ui.client.instance
    vault.openPasskeyExamples()
    assert.equal(vault.screen(), 'list')
    assert.ok(!ui.find('button', 'Test passkeys'))
    assert.equal(vault.testPasskey('missing'), undefined)
    await ui.click('Test connection')
    const rejected = vault.connectionPrompt()
    await ui.click('Lock vault')
    ui.locked()
    rejected.respond(true)
    assert.equal(await rejected.request.result, false)
    await ui.unlock(secret)
    await ui.click('Test connection')
    const expired = vault.connectionPrompt()
    await ui.idle()
    ui.locked()
    assert.equal(await expired.request.result, false)
    assert.ok(!vault.connectionPrompt())
    await ui.unlock(secret)
    const decision = vault.testConnection()
    await ui.client.applied()
    const prompt = vault.connectionPrompt()
    ui.close()
    prompt.respond(true)
    assert.equal(await decision, false)
    assert.ok(!vault.connectionPrompt() && ui.client.app.destroyed)
    assert.equal(ui.clipboard.length, 0)
    console.log('PASS connection dismissed on lock, timeout and window close')
    return
  }
  if (process.argv[2] === '--history') {
    const expected = directory ? ['profile-init', 'profile-initialized', 'profile-saved'] : []
    assert.deepEqual(ui.trace, expected)
    await exerciseGeneratorHistory(ui, alias, secret)
    assert.deepEqual(ui.trace, expected)
    return
  }
  if (process.argv[2] === '--switcher') {
    await ui.click('New item')
    await ui.click('Secure note')
    await ui.enter('Name', doc, 'entry')
    await ui.click('Save')
    await exerciseSwitcher(ui, alias, secret, doc)
    return
  }
  if (process.argv[2] === '--change-password') {
    await exercisePasswordChange(ui, alias, secret, launch)
    return
  }
  const sshName = 'Desk SSH key'
  async function checkSshLock(ssh) {
    await ui.enter('Search vault', sshName, 'entry')
    await ui.click(sshName)
    checkSsh(ssh, ui.client.instance.selected(), ui)
    await ui.click('Cancel')
    await ui.click('Test SSH request for ' + sshName)
    assert.ok(ui.client.instance.sshPrompt() && ui.find('button', 'Authorize'))
    const pending = ui.client.instance.sshPrompt()
    await ui.click('Lock vault')
    pending.respond(true)
    ui.locked()
    assert.ok(ui.client.instance.sshPrompt() === null && !ui.find('button', 'Authorize'))
    console.log('PASS offline SDK SSH generation, replacement, reopen and pending request cleared on lock')
  }
  if (process.argv[2] === '--ssh') {
    await ui.click('New item')
    await ui.click('SSH key')
    await ui.enter('Name', sshName, 'entry')
    const expected = await generateSsh(ui)
    await ui.click('Save')
    assert.ok(sealedSsh(ui.client.instance.storage.read(alias)))
    await ui.click('Lock vault')
    ui.locked()
    await ui.unlock(secret)
    await checkSshLock(expected)
    await ui.unlock(secret)
    await exerciseSshRestore({ ...ui, vault: ui.client.instance }, secret, sshName, expected)
    assert.ok(sealedSsh(ui.client.instance.storage.read(alias)))
    return
  }
  const menu = ui.find('button', 'Switch account')
  assert.ok(menu && !ui.find('button', 'Send') && !ui.find('button', 'Shared folders'))
  const openAccountMenu = menu.events.get('activate')
  await ui.enter('Search vault', 'кален', 'entry')
  await ui.click('Hide navigation')
  assert.ok(menu.disposed && !ui.find('button', 'Switch account') && ui.find('button', 'Lock vault'))
  openAccountMenu({})
  await ui.client.applied()
  assert.ok(!ui.client.instance.switchMenu())
  await ui.click('Show navigation')
  await ui.click('Switch account')
  assert.ok(ui.client.instance.switchMenu().active.id === alias && !ui.find('entry', 'Search vault'))
  await ui.click('Cancel')
  assert.equal(ui.find('entry', 'Search vault').props.text, 'кален')
  await ui.click('Clear search')
  console.log('PASS offline sidebar switcher projection and retired actions')
  const types = ['Login', 'Secure note', 'Card', 'Identity', 'SSH key', 'Bank account', 'Driver’s license', 'Passport']
  let ssh
  for (const type of types) {
    await ui.click('New item')
    await ui.click(type)
    await ui.enter('Name', type === 'Secure note' ? doc : 'Desk ' + type, 'entry')
    if (type === 'Secure note') {
      await ui.click('Show notes')
      await ui.enter('Notes', 'Synthetic private note', 'textview')
    } else if (type === 'Login') {
      await ui.enter('Password', 'Synthetic vault value')
      await ui.enter('Website', 'https://first.invalid', 'entry')
      await ui.click('Websites')
      await ui.select('Match detection', 'Base domain')
      await ui.click('Add website')
      await ui.enter('Website address', 'https://extra.invalid', 'entry')
      await ui.select('Match detection', 'Never')
      await ui.click('Custom fields')
      await ui.click('Add hidden')
      await ui.enter('Field name', 'Test custom field', 'entry')
      await ui.enter('Field value', 'Synthetic custom value')
    } else if (type === 'SSH key') {
      ssh = await generateSsh(ui)
    }
    await ui.click('Save')
    assert.ok(ui.find('button', 'New item'), 'Failed to encrypt ' + type)
    if (type === 'SSH key') checkSsh(ssh, ui.client.instance.items().find(row => row.name === sshName))
  }
  const stored = ui.client.instance.storage.read(alias)
  assert.ok(stored && JSON.parse(stored).encrypted.length > 100)
  assert.ok(sealedSsh(stored), 'Unsealed SSH data in offline profile')
  for (const text of [secret, doc, 'Synthetic private note', 'Synthetic vault value', 'Synthetic custom value',
    'Personal', 'Travel checklist', 'alex@example.invalid', 'Desk Login']) {
    assert.ok(!stored.includes(text), 'Unsealed profile data')
  }
  await ui.enter('Search vault', doc, 'entry')
  await ui.click(doc)
  await ui.click('Show notes')
  const retired = ui.find('textview', 'Notes')
  const profile = ui.client.instance.profile
  const lock = profile.lock.bind(profile)
  const latch = Promise.withResolvers()
  profile.lock = async () => { await latch.promise; await lock() }
  ui.shortcut(108, 4)
  await ui.client.applied()
  ui.locked()
  assert.ok(ui.client.instance.busy(), 'Lock did not exercise pending SDK cleanup')
  assert.ok(retired.disposed && !retired.events.size)
  latch.resolve()
  await ui.client.instance.settled()
  await ui.client.applied()
  assert.ok(!ui.client.instance.busy())
  console.log('PASS SDK lock and encrypted writes for all eight types')
  if (directory) {
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.ok(readFileSync(file, 'utf8') === stored)
    const link = directory + '/nona-bitwarden-test-v1-link.enc'
    symlinkSync(file, link)
    assert.throws(() => ui.client.instance.storage.read('link'), /Unsafe/)
    unlinkSync(link)
    ui.close()
    ui = await launch()
    await ui.click(alias)
    console.log('PASS Linux private file and process-independent profile listing')
  }
  await ui.unlock('deliberately incorrect synthetic value')
  ui.locked()
  assert.ok(ui.client.instance.storage.read(alias) === stored)
  await ui.unlock(secret)
  assert.ok(ui.find('button', 'Lock vault'), 'Failed to reopen the SDK profile')
  const snapshot = ui.client.instance.items()
  assert.equal(snapshot.length, 14)
  checkSsh(ssh, snapshot.find(row => row.name === sshName))
  assert.equal(new Set(snapshot.map(item => item.type)).size, 8)
  assert.equal(ui.client.instance.folders().length, 2)
  assert.ok(snapshot.find(item => item.name === doc)?.notes === 'Synthetic private note')
  const login = snapshot.find(item => item.name === 'Desk Login')
  assert.ok(login?.fields.password === 'Synthetic vault value')
  assert.ok(login?.customFields[0]?.value === 'Synthetic custom value')
  assert.ok(login.uriMatch === 0 && login.fields.uri === 'https://first.invalid')
  assert.ok(login.additionalUris.length === 1 && login.additionalUris[0].uri === 'https://extra.invalid' &&
    login.additionalUris[0].match === 5)
  console.log('PASS rejected wrong password and restored SDK ciphers and folders')
  const backupPassword = 'synthetic export only'
  const storage = ui.client.instance.storage
  let exported, filename
  assert.equal(ui.client.instance.exportCounts().excluded, 3)
  await assert.rejects(ui.client.instance.profile.exportEncrypted(backupPassword), /excluded item types/)
  if (!directory) {
    storage.persistent = true
    storage.exportFile = (id, contents) => {
      exported = contents
      filename = 'bitwarden-export-' + id + '.json'
      return filename
    }
    storage.backupFiles = () => [filename]
    storage.backup = name => { assert.ok(name === filename); return exported }
    await ui.click('Favorites')
    await ui.click('All items')
  }
  await ui.click('Export vault')
  await ui.verify(secret)
  assert.ok(!ui.find('button', 'Export') && !ui.find('password', 'File password'))
  await ui.dispatch('toggle', 'Allow partial export', 'change', {checked: true})
  const firstSubmit = ui.find('button', 'Export')
  assert.equal(firstSubmit.props.enabled, false)
  await ui.enter('File password', backupPassword)
  await ui.enter('Confirm file password', backupPassword)
  assert.ok(firstSubmit.props.enabled)
  const expiredClick = firstSubmit.events.get('activate')
  await ui.click('Cancel')
  assert.equal(ui.client.instance.screen(), 'list')
  assert.ok(firstSubmit.disposed && !ui.client.instance.allowPartial())
  await ui.click('Export vault')
  await ui.verify(secret)
  await ui.dispatch('toggle', 'Allow partial export', 'change', {checked: true})
  assert.ok(!ui.find('password', 'File password').props.text && !ui.find('password', 'Confirm file password').props.text)
  await ui.enter('File password', backupPassword)
  await ui.enter('Confirm file password', backupPassword + 'x')
  assert.equal(ui.find('button', 'Export').props.enabled, false)
  assert.ok(ui.all('text').some(node => node.props.text === 'File passwords do not match.'))
  await ui.dispatch('password', 'Confirm file password', 'activate', {})
  assert.ok(!ui.client.instance.exported() && !exported)
  await ui.enter('Confirm file password', backupPassword)
  expiredClick({})
  await ui.client.applied()
  assert.ok(!ui.client.instance.busy() && !ui.client.instance.exported() && !exported)
  const exportProfile = ui.client.instance.profile
  const realExport = exportProfile.exportEncrypted
  const stalled = Promise.withResolvers()
  const entered = Promise.withResolvers()
  exportProfile.exportEncrypted = () => { entered.resolve(); return stalled.promise }
  const realWrite = storage.exportFile
  let attempts = 0
  storage.exportFile = () => { attempts++; throw Error('Revoked export reached storage') }
  try {
    // Revoke consent before the disabled fieldset reaches the next native frame.
    ui.find('button', 'Export').events.get('activate')({})
    ui.find('toggle', 'Allow partial export').events.get('change')({checked: false})
    await Promise.race([entered.promise, ui.client.instance.settled()])
    await ui.client.applied()
    assert.ok(!ui.client.instance.allowPartial() && !ui.find('button', 'Export'))
    stalled.resolve('discarded test result')
    await ui.client.instance.settled()
    await ui.client.applied()
    assert.equal(attempts, 0, 'A revoked partial export must never reach storage')
    assert.ok(!ui.client.instance.exported())
  } finally {
    stalled.resolve('discarded test result')
    exportProfile.exportEncrypted = realExport
    storage.exportFile = realWrite
  }
  console.log('PASS revocation before the disabled frame prevents a late export write')
  assert.equal(ui.client.instance.screen(), 'list')
  const retry = async () => {
    await ui.click('Export vault')
    assert.ok(ui.find('button', 'Verify password') && !ui.find('password', 'File password'))
    await ui.verify(secret)
    await ui.dispatch('toggle', 'Allow partial export', 'change', {checked: true})
    await ui.enter('File password', backupPassword)
    await ui.enter('Confirm file password', backupPassword)
  }
  await retry()
  try {
    exportProfile.exportEncrypted = async () => 'synthetic rejected write'
    storage.exportFile = () => { attempts++; throw Error('Test storage failure') }
    await ui.dispatch('password', 'Confirm file password', 'activate', {})
    assert.equal(attempts, 1)
    assert.equal(ui.client.instance.screen(), 'list')
    assert.ok(!ui.client.instance.exported() && ui.client.instance.alert().startsWith('Export failed.'))
    assert.ok(!ui.find('password', 'File password') && !ui.client.instance.allowPartial())
  } finally {
    exportProfile.exportEncrypted = realExport
    storage.exportFile = realWrite
  }
  await retry()
  console.log('PASS repeat profile confirmation after a failed export write')
  await ui.click('Export')
  assert.ok(!ui.find('password', 'File password') && !ui.find('button', 'Export'))
  assert.ok(ui.client.instance.exported(), 'Export did not pass the record check')
  console.log('PASS Desktop export dialog, cancel, password mismatch and external form submission')
  if (directory) {
    const files = readdirSync(directory).filter(name => name.endsWith('.json'))
    assert.equal(files.length, 1)
    filename = files[0]
    const backup = directory + '/' + files[0]
    assert.equal(statSync(backup).mode & 0o777, 0o600)
    exported = readFileSync(backup, 'utf8')
    assert.equal(storage.backupFiles()[0], filename)
    assert.ok(storage.backup(filename) === exported)
    assert.throws(() => storage.backup('../' + filename), /Unsafe/)
    const untrusted = 'bitwarden-export-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.json'
    symlinkSync(backup, directory + '/' + untrusted)
    assert.throws(() => storage.backup(untrusted), /Unsafe/)
    unlinkSync(directory + '/' + untrusted)
  }
  await ui.click('Back to vault')
  assert.ok(!ui.client.instance.allowPartial())
  const envelope = JSON.parse(exported)
  assert.ok(sealedSsh(exported), 'Unsealed SSH data in export')
  assert.ok(envelope.encrypted && envelope.passwordProtected && envelope.data && envelope.encKeyValidation_DO_NOT_EDIT)
  assert.ok(!exported.includes(doc) && !exported.includes(backupPassword) && !exported.includes('Desk Login'))
  console.log('PASS Bitwarden SDK password-protected JSON envelope')
  const fixture = 'bitwarden-import-synthetic.csv'
  const csv = 'folder,type,name,login_username,login_password,reprompt\nWork/Test,login,Private fixture,hiddenuser,synthetic_csv_cell,1\nWork,note,CSV note,,,0'
  if (directory) {
    const target = directory + '/' + fixture
    assert.throws(() => storage.csv('../' + fixture), /Unsafe/)
    symlinkSync(file, target)
    assert.throws(() => storage.csv(fixture), /Unsafe/)
    unlinkSync(target)
    writeFileSync(target, csv, { mode: 0o600, flag: 'wx' })
  } else {
    // Exercise the same UI with an injected file source. No filesystem claim on Windows.
    storage.persistent = true
    storage.csvFiles = () => [fixture]
    storage.csv = name => { assert.equal(name, fixture); return csv }
    await ui.click('Favorites')
    await ui.click('All items')
  }
  const openSource = async label => {
    await ui.click('Import data')
    assert.equal(ui.find('button', 'Continue import').props.enabled, false)
    await ui.click(label)
    await ui.click('Continue import')
  }
  await ui.click('Import data')
  await ui.click('Bitwarden CSV')
  await ui.enter('Search sources', 'no match', 'entry')
  assert.ok(!ui.find('button', 'Bitwarden CSV') && !ui.find('button', 'Bitwarden encrypted JSON'))
  assert.equal(ui.find('button', 'Continue import').props.enabled, false)
  await ui.enter('Search sources', 'CsV bitward', 'entry')
  assert.ok(ui.find('button', 'Bitwarden CSV') && !ui.find('button', 'Bitwarden encrypted JSON'))
  await ui.click('Continue import')
  assert.equal(ui.client.instance.importFormat(), 'bitwardencsv')
  await ui.click('Preview import')
  assert.equal(ui.client.instance.preview()?.items.length, 2)
  await ui.click('Back to sources')
  assert.equal(ui.client.instance.preview(), null)
  assert.equal(ui.client.instance.files().length, 0)
  assert.equal(ui.find('entry', 'Search sources').props.text, 'CsV bitward')
  assert.ok(ui.find('button', 'Continue import').props.enabled)
  await ui.click('Continue import')
  assert.ok(!ui.find('button', 'Confirm import'))
  await ui.click('Preview import')
  await ui.click('Cancel')
  assert.equal(ui.client.instance.preview(), null)
  assert.ok(storage.read(alias) === stored)
  await ui.select('Filter by folder', 'Work')
  const originalFolder = ui.client.instance.folderId()
  assert.ok(originalFolder)
  await openSource('Bitwarden CSV')
  await ui.click('Preview import')
  await ui.click('Confirm import')
  assert.equal(ui.client.instance.folderId(), originalFolder)
  assert.equal(ui.client.instance.importFormat(), null)
  assert.ok(ui.client.instance.results().some(item => item.name === 'CSV note'))
  console.log('PASS Desktop import picker, hidden choice, back, cancelled preview and folder return')
  assert.equal(ui.client.instance.items().length, 16)
  assert.equal(ui.client.instance.folders().length, 3)
  const imported = storage.read(alias)
  assert.ok(imported !== stored && !imported.includes('synthetic_csv_cell') && !imported.includes('Private fixture'))
  await ui.select('Filter by folder', 'All folders')
  await checkSshLock(ssh)
  await ui.unlock(secret)
  await ui.enter('Search vault', 'hiddenuser', 'entry')
  assert.equal(ui.client.instance.results().length, 0)
  await ui.enter('Search vault', 'Private fixture', 'entry')
  await exerciseProtectedCopy(ui, secret)
  await ui.click('Private fixture')
  assert.ok(!ui.find('password', 'Password') && ui.find('button', 'Verify password'))
  await ui.verify('incorrect test password')
  assert.ok(!ui.find('password', 'Password') && ui.find('button', 'Verify password'))
  assert.ok(!ui.find('password', 'Test password').props.text)
  await ui.verify(secret)
  assert.ok(ui.find('password', 'Password').props.text === 'synthetic_csv_cell')
  await ui.click('Folder & notes')
  assert.ok(ui.find('toggle', 'Require profile password').props.checked)
  await ui.click('Cancel')
  await ui.click('Bulk actions')
  await ui.click('Select all matches')
  await ui.click('Add to favorites')
  assert.ok(ui.find('button', 'Verify password'))
  await ui.click('Cancel')
  assert.ok(storage.read(alias) === imported)
  await ui.click('Favorite')
  await ui.verify(secret)
  assert.ok(ui.client.instance.results()[0]?.favorite)
  await ui.click('Private fixture')
  await ui.click('Lock vault')
  ui.locked()
  await ui.unlock(secret)
  assert.ok(ui.client.instance.items().some(item => item.name === 'Private fixture' && item.favorite && item.reprompt))
  console.log('PASS staged CSV import, protected item reprompt, bulk cancellation and encrypted reopen')
  const delayed = Promise.withResolvers()
  const account = ui.client.instance.profile
  const save = account.save.bind(account)
  account.save = async data => { await delayed.promise; await save(data) }
  await ui.enter('Search vault', 'Desk Login', 'entry')
  await ui.click('Desk Login')
  await ui.enter('Name', 'Pending update', 'entry')
  ui.find('button', 'Save').events.get('activate')({})
  await ui.client.applied()
  assert.ok(ui.client.instance.busy())
  assert.equal(ui.find('button', 'Save').props.enabled, false)
  assert.equal(ui.find('entry', 'Name').props.enabled, false)
  assert.ok(ui.find('button', 'Lock vault').props.enabled)
  ui.find('entry', 'Name').events.get('input')({text: 'Ignored edit'})
  await ui.client.applied()
  assert.ok(ui.find('entry', 'Name').props.text === 'Pending update', 'Disabled edit changed the pending value')
  const idle = ui.idle()
  await ui.client.applied()
  ui.locked()
  delayed.resolve()
  await idle
  ui.locked()
  console.log('PASS locked scene before key teardown and during an outstanding save')
  await ui.unlock(secret)
  await ui.enter('Search vault', 'Pending update', 'entry')
  await ui.click('Pending update')
  const refused = Promise.withResolvers()
  ui.client.instance.profile.save = async () => { await refused.promise; throw Error('Synthetic write failure') }
  ui.find('button', 'Save').events.get('activate')({})
  await ui.client.applied()
  ui.shortcut(108, 4)
  await ui.client.applied()
  ui.locked()
  refused.resolve()
  await ui.client.instance.settled()
  await ui.client.applied()
  assert.ok(ui.find('button', 'Dismiss warning'))
  await ui.click('Dismiss warning')
  assert.ok(!ui.client.instance.interruptedWrite())
  console.log('PASS late failure warning after lock without showing the draft')
  await ui.unlock(secret)
  const original = storage.read(alias)
  const existingIds = new Set(ui.client.instance.items().map(item => item.id))
  const preview = async value => {
    await ui.enter('Export password', value)
    await ui.click('Preview backup')
  }
  await openSource('Bitwarden encrypted JSON')
  assert.ok(ui.find('dropdown', 'Backup file'))
  await ui.enter('Export password', backupPassword)
  ui.client.instance.escape()
  await ui.client.applied()
  assert.ok(!ui.find('password', 'Export password') && ui.find('button', 'Continue import'))
  await ui.click('Continue import')
  assert.ok(!ui.find('password', 'Export password').props.text)
  await preview('different synthetic export password')
  assert.ok(!ui.client.instance.preview())
  assert.ok(!ui.find('password', 'Export password').props.text && storage.read(alias) === original)
  const read = storage.backup.bind(storage)
  storage.backup = () => JSON.stringify({ ...envelope, kdfMemory: 4096 })
  await preview(backupPassword)
  assert.ok(!ui.client.instance.preview())
  storage.backup = () => JSON.stringify({ ...envelope, data: envelope.data.slice(0, -8) })
  await preview(backupPassword)
  assert.ok(!ui.client.instance.preview() && storage.read(alias) === original)
  storage.backup = read
  await preview(backupPassword)
  const staged = ui.client.instance.preview()
  assert.ok(staged && staged.items.length === 11 && !staged.folders.length, 'Incorrect backup preview')
  assert.ok(!ui.find('password', 'Export password'))
  assert.ok(staged.items.every(item => !existingIds.has(item.id)))
  await ui.click('Cancel')
  assert.ok(!ui.client.instance.preview() && storage.read(alias) === original)
  await openSource('Bitwarden encrypted JSON')
  await preview(backupPassword)
  await ui.click('Confirm restore')
  assert.ok(!ui.client.instance.preview() && storage.read(alias) !== original)
  await ui.click('Lock vault')
  ui.locked()
  await ui.unlock(secret)
  const added = ui.client.instance.items().filter(item => !existingIds.has(item.id))
  assert.equal(added.length, 11)
  checkSsh(ssh, added.find(row => row.name === sshName))
  assert.equal(new Set(added.map(item => item.type)).size, 5)
  assert.equal(ui.client.instance.folders().length, 3)
  const restored = added.find(item => item.name === 'Desk Login')
  assert.ok(restored && restored.fields.password === 'Synthetic vault value' &&
    restored.customFields[0].value === 'Synthetic custom value' && restored.uriMatch === 0 &&
    restored.additionalUris[0].match === 5 && restored.revisionDate === login.revisionDate)
  assert.ok(added.find(item => item.name === doc)?.notes === 'Synthetic private note')
  assert.ok(!storage.read(alias).includes('Synthetic custom value'))
  console.log('PASS explicit partial export, invalid backup rejection, cancelled restore and five types after reopen')
  await exercisePin(ui, alias, secret, doc)
  await exerciseSwitcher(ui, alias, secret, doc)
  await ui.click('Lock vault')
  await ui.click('Back to profiles')
  const updated = ui.client.instance.storage.read(alias)
  assert.ok(updated !== stored)
  const damaged = JSON.parse(updated)
  const index = Math.floor(damaged.encrypted.length / 2)
  damaged.encrypted = damaged.encrypted.slice(0, index) + (damaged.encrypted[index] === 'a' ? 'b' : 'a') +
    damaged.encrypted.slice(index + 1)
  ui.client.instance.storage.write(alias, updated, JSON.stringify(damaged))
  await ui.click(alias)
  await ui.unlock(secret)
  ui.locked()
  assert.throws(() => ui.client.instance.storage.write(alias, stored, stored), /changed/)
  console.log('PASS refused damaged local data and stale writes')
}
try {
  await runProfile()
} finally {
  if (!ui.client.app.destroyed) ui.close()
  if (directory) rmSync(directory, {recursive: true, force: true})
}
