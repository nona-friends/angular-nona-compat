import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { createTestGui } from '../../test-gui.mjs'
import { exerciseSends } from './send.test.mjs'
import { exerciseSharing } from './sharing.test.mjs'
import { exerciseServerImport } from './server-import.test.mjs'
import { exerciseSync } from './sync.test.mjs'
import { SdkRequest, sdkFetch, testOrigin } from './sdk/http.js'

const bundle = await readFile(new URL('../../out/bitwarden/witness.js', import.meta.url), 'utf8')
const script = fileURLToPath(new URL('../../ci/bitwarden-desktop.server.py', import.meta.url))
const password = 'ONLY_SYNTHETIC_master_42'
const note = 'ONLY_SYNTHETIC_note'
const login = 'ONLY_SYNTHETIC_user'
const restored = 'Восстановлено'
const alias = 'desk-test'
const marker = 'ONLY_SYNTHETIC_'

// Refuse invalid destinations before fetch. The test runner never selects a
// remote service from caller-provided environment variables.
delete process.env.NONA_BITWARDEN_TEST_PORT
assert.equal(testOrigin(), null)
for (const invalid of ['80', '65536', '1024/path', '5000@localhost', '01234', '0']) {
  process.env.NONA_BITWARDEN_TEST_PORT = invalid
  assert.equal(testOrigin(), null)
}
process.env.NONA_BITWARDEN_TEST_PORT = '43210'
for (const [method, url] of [['GET', 'http://127.0.0.1:43211/api/accounts/profile'],
  ['POST', testOrigin() + '/unknown'], ['GET', testOrigin() + '/api/sync?excludeDomains=true#x']]) {
  await assert.rejects(sdkFetch(new SdkRequest(url, {method})), /isolated test endpoint/)
}
delete process.env.NONA_BITWARDEN_TEST_PORT

async function exercise(port) {
  const { gui, all, close } = createTestGui()
  const calls = []
  let fault, paused, hintReply, denyUpdate = false, denyHint = false, aborted = false, closed = 0
  // Drive the one-hour token deadline without sleeping or changing SDK time.
  const deadlines = new Map()
  const context = {
    testGui: gui, WebAssembly: undefined, TextEncoder, TextDecoder, Blob, AbortController,
    performance, crypto: { getRandomValues: array => globalThis.crypto.getRandomValues(array) },
    queueMicrotask,
    setTimeout(fn, ms, ...args) {
      if (!(ms > 3_000_000 && ms <= 3_600_000)) return setTimeout(fn, ms, ...args)
      const handle = {}
      deadlines.set(handle, () => fn(...args))
      return handle
    },
    clearTimeout(handle) {
      if (!deadlines.delete(handle)) clearTimeout(handle)
    },
    console: { log(line) { assert.ok(line === 'closed'); closed++ }, error() { assert.fail('Unexpected error log') } },
    process: { platform: process.platform, env: { NONA_BITWARDEN_TEST_PORT: port } },
    async fetch(url, init) {
      assert.ok(url.startsWith('http://127.0.0.1:' + port + '/'))
      assert.equal(init.redirect, 'error')
      const path = new URL(url).pathname
      const label = init.method + ' ' + path.replace(/[0-9a-f-]{36}/g, ':id')
      calls.push(label)
      if (init.body) {
        const body = await new Request(url, init).text()
        assert.ok(!body.includes(marker) && !body.includes(password), 'Sent a plaintext fixture')
        if (path === '/identity/accounts/register/finish') {
          assert.equal(JSON.parse(body).masterPasswordHint, 'Synthetic reminder')
        }
        if (path === '/api/accounts/password-hint') {
          const request = JSON.parse(body)
          assert.deepEqual(Object.keys(request), ['email'])
          assert.ok(request.email === alias + '@example.invalid' || request.email === 'unknown@example.invalid')
          assert.ok(!new Headers(init.headers).has('authorization'))
          if (hintReply) await hintReply.promise
          if (denyHint) {
            denyHint = false
            return Response.json({}, { status: 503 })
          }
        }
        if (path === '/api/ciphers/import' || path === '/api/ciphers/import-organization') {
          const payload = JSON.parse(body)
          const invalid = async (change, status = 400) => {
            const bad = structuredClone(payload)
            change(bad)
            const rejected = await fetch(url, { ...init, body: JSON.stringify(bad) })
            assert.equal(rejected.status, status)
            await rejected.arrayBuffer()
          }
          // Change the last item so a partial commit would leave a detectable extra row.
          await invalid(data => { data.ciphers.at(-1).key = 'invalid' })
          await invalid(data => { data.ciphers[0].encryptedFor = crypto.randomUUID() }, 403)
          if (payload.folderRelationships.length) {
            await invalid(data => { data.folderRelationships[0].key = -1 })
            await invalid(data => { data.folderRelationships[0].value = true })
          }
          if (payload.collections) {
            await invalid(data => { data.collections[0].id = crypto.randomUUID() }, 403)
            await invalid(data => { data.collectionRelationships = [] })
            await invalid(data => { data.collections[0].users = [{}] })
          }
        }
      }
      if (denyUpdate && label === 'PUT /api/ciphers/:id') {
        denyUpdate = false
        return Response.json({}, { status: 403 })
      }
      if (path === '/api/sync' && paused) {
        paused.resolve()
        return new Promise((resolve, reject) => init.signal.addEventListener('abort', () => {
          aborted = true
          reject(new Error('Cancelled test request'))
        }, { once: true }))
      }
      const response = await fetch(url, init)
      if (!response.ok) console.log(label, 'HTTP', response.status)
      if (fault && path === '/api/sync') {
        const data = await response.json()
        const modify = fault
        fault = undefined
        modify(data)
        return Response.json(data)
      }
      return response
    },
  }
  runInNewContext(bundle, context)
  for (const name of ['window', 'document', 'Request', 'Response', 'Headers']) {
    assert.equal(context[name], undefined, 'Unexpected browser global')
  }
  const client = await context.desktopReady
  const vault = client.instance
  const find = (kind, name) => all(kind).find(node => node.props.accessibleName === name)
  const activate = (kind, name, event, value) => {
    const node = find(kind, name)
    assert.ok(node && node.props.enabled !== false, 'Unavailable control ' + (name.includes(marker) ? 'fixture' : name))
    node.events.get(event)(value)
  }
  const dispatch = async (...args) => {
    activate(...args)
    await vault.settled()
    await client.applied()
  }
  const click = name => dispatch('button', name, 'activate', {})
  const enter = (name, text, kind = 'entry') => dispatch(kind, name, 'input', {text})
  const change = (name, checked) => dispatch('toggle', name, 'change', {checked})
  const select = (name, label) => {
    const choice = find('dropdown', name).props.items.find(opt => opt.label === label)
    assert.ok(choice)
    return dispatch('dropdown', name, 'change', {selectedId: choice.id})
  }
  const locked = () => {
    assert.ok(find('button', 'Sign in'))
    assert.ok(!find('password', 'Test password').props.text)
    assert.ok(!vault.items().length && !vault.folders().length && !vault.sends().length)
    assert.ok(!vault.teams().length && !vault.collections().length && !vault.owner() && !vault.sharedId())
    assert.equal(deadlines.size, 0)
    assert.ok(!vault.profile && !vault.selected() && !vault.visible().length && !all('textview').length)
  }
  const item = name => vault.items().find(row => row.name === name)
  const count = path => calls.filter(call => call === path).length
  const signIn = async secret => {
    await enter('Test password', secret, 'password')
    await click('Sign in')
  }
  try {
    exerciseSync(context.parseSync)
    console.log('PASS strict sync schema, personal types, team roles, permissions and cross-team references')
    await click('Sign in to test server')
    await enter('Profile alias', 'unknown')
    await enter('Test password', password, 'password')
    await click('Get password hint')
    assert.ok(!all('password').length)
    assert.equal(find('entry', 'Hint account alias').props.text, 'unknown')
    await enter('Hint account alias', 'unknown@other.invalid')
    assert.equal(find('button', 'Request hint').props.enabled, false)
    await enter('Hint account alias', 'unknown')
    await click('Cancel')
    assert.ok(!find('password', 'Test password').props.text)
    assert.equal(find('entry', 'Profile alias').props.text, 'unknown')
    const hintPost = 'POST /api/accounts/password-hint'
    assert.equal(count(hintPost), 0)
    await click('Get password hint')
    await enter('Hint account alias', 'edited')
    vault.escape()
    await client.applied()
    assert.equal(find('entry', 'Profile alias').props.text, 'edited')
    await click('Get password hint')
    await enter('Hint account alias', 'unknown')
    hintReply = Promise.withResolvers()
    activate('button', 'Request hint', 'activate', {})
    await client.applied()
    assert.equal(find('entry', 'Hint account alias').props.enabled, false)
    assert.equal(find('button', 'Cancel').props.enabled, false)
    hintReply.resolve()
    await vault.settled()
    await client.applied()
    hintReply = undefined
    assert.equal(count(hintPost), 1)
    const unknownNotice = vault.alert()
    assert.ok(unknownNotice.startsWith('Request accepted.') && !vault.profile)
    await click('Back to profiles')
    await click('Register on test server')
    const hintText = () => all('text').some(node => node.props.text.includes('Synthetic reminder'))
    assert.ok(!hintText())
    await change('Add synthetic password hint', true)
    assert.ok(hintText())
    await enter('Profile alias', 'user@example.invalid')
    await enter('Test password', password, 'password')
    await enter('Confirm test password', password, 'password')
    assert.equal(find('button', 'Register and sign in').props.enabled, false)
    await enter('Profile alias', alias)
    await enter('Test password', 'Synthetic reminder', 'password')
    await enter('Confirm test password', 'Synthetic reminder', 'password')
    assert.equal(find('button', 'Register and sign in').props.enabled, false)
    assert.equal(count('POST /identity/accounts/register/finish'), 0)
    await enter('Test password', password, 'password')
    await enter('Confirm test password', password, 'password')
    await click('Register and sign in')
    assert.ok(find('button', 'Sync now') && !vault.items().length)
    assert.ok(!find('button', 'Bulk actions') && !find('button', 'Export vault'))
    assert.ok(count('POST /identity/accounts/register/finish') === 1 && count('GET /api/sync') === 1)
    console.log('PASS SDK V2 registration, password login, unlock and empty sync')
    if (process.argv[2] === '--registration') {
      await click('Lock vault')
      locked()
      return
    }
    const requests = calls.length
    context.process.env.NONA_BITWARDEN_TEST_PORT = port === '41234' ? '41235' : '41234'
    await click('Sync now')
    assert.ok(vault.alert().startsWith('Sync failed.') && calls.length === requests)
    context.process.env.NONA_BITWARDEN_TEST_PORT = port
    await click('Folders')
    await enter('Folder name', 'ONLY_SYNTHETIC_folder')
    await click('Add folder')
    assert.ok(vault.folders().length === 1)
    const folder = vault.folders()[0].id
    await click('Rename')
    await enter('Folder name', 'Работа')
    await click('Save folder')
    assert.ok(vault.folders()[0]?.name === 'Работа' && vault.folders()[0].id === folder)
    await click('Back to vault')
    await click('New item')
    await click('Login')
    await enter('Name', login)
    await enter('Password', 'ONLY_SYNTHETIC_password', 'password')
    await click('Folder & notes')
    await select('Folder', 'Работа')
    await click('Save')
    assert.ok(item(login)?.folderId === folder)
    await click(login)
    await enter('Password', 'ONLY_SYNTHETIC_updated', 'password')
    await click('Save')
    assert.ok(item(login)?.fields.password === 'ONLY_SYNTHETIC_updated')
    await click('Favorite')
    assert.ok(item(login)?.favorite)
    await click('Archive item')
    assert.ok(item(login)?.archived)
    await click('Archive')
    await click('Move to trash')
    await click('Confirm trash')
    await click('Trash')
    await click('Restore')
    assert.ok(!item(login)?.deleted && item(login)?.archived)
    await click('Archive')
    await click('Unarchive')
    await click('All items')
    await click('Move to trash')
    await click('Confirm trash')
    assert.ok(item(login)?.deleted)
    await click('Trash')
    await click('Restore')
    assert.ok(!item(login)?.deleted)
    await click('All items')
    await click('Folders')
    await click('Remove folder')
    assert.ok(!vault.folders().length && item(login)?.folderId === null)
    await click('Back to vault')
    console.log('PASS encrypted folder and login writes, favorites, archive, trash, restore, folder removal')
    await click('New item')
    await click('Secure note')
    await enter('Name', note)
    await click('Show notes')
    await enter('Notes', restored, 'textview')
    fault = () => { throw Error('Lost response after commit') }
    await click('Save')
    assert.ok(!item(note) && vault.alert().includes('sync'))
    const writes = count('POST /api/ciphers')
    await click('Save')
    assert.equal(count('POST /api/ciphers'), writes)
    await click('Cancel')
    await click('Sync now')
    assert.ok(item(note)?.notes === restored && vault.items().length === 2)
    for (const damage of [
      data => { data.ciphers[0].data = 'invalid encrypted payload' },
      data => { data.profile.email = 'other@example.invalid' },
      data => { data.profile.accountKeys.securityState.securityState = 'unexpected replacement' },
      data => { delete data.profile.accountKeys },
      data => { delete data.sends },
    ]) {
      const previous = vault.items()
      fault = damage
      await click('Sync now')
      assert.ok(vault.items() === previous && vault.alert().startsWith('Sync failed.'))
    }
    await click('Sync now')
    assert.equal(vault.alert(), 'Sync complete')
    console.log('PASS lost reply without replay, atomic rejection of incomplete, mismatched and damaged sync')
    await exerciseSends({client, click, enter, change, find})
    assert.ok(count('POST /api/sends') === 1 && count('PUT /api/sends/:id') === 1 &&
      count('DELETE /api/sends/:id') === 1)
    console.log('PASS hidden text Send create, search, reveal, edit, expiry, disable and delete')
    const remaining = ['Card', 'Identity', 'SSH key', 'Bank account', 'Driver’s license', 'Passport']
    for (const type of remaining) {
      await click('New item')
      await click(type)
      await enter('Name', 'ONLY_SYNTHETIC_' + type)
      await click('Save')
      assert.ok(item('ONLY_SYNTHETIC_' + type), 'Could not save ' + type)
    }
    await click('Lock vault')
    locked()
    await click('Get password hint')
    assert.equal(find('entry', 'Hint account alias').props.text, alias)
    assert.equal(find('entry', 'Hint account alias').props.enabled, false)
    vault.sendHint('unknown')
    assert.equal(count(hintPost), 1)
    denyHint = true
    await click('Request hint')
    assert.ok(vault.alert().startsWith('Could not request') && !denyHint && !vault.profile)
    await click('Request hint')
    locked()
    assert.ok(vault.alert() === unknownNotice && !hintText() && count(hintPost) === 3)
    console.log('PASS isolated hint requests, alias validation, no password retention, generic reply and retry')
    await signIn('wrong-synthetic-value')
    locked()
    await click('Back to profiles')
    await click('Sign in to test server')
    await enter('Profile alias', alias)
    await signIn(password)
    assert.ok(item(note)?.notes === restored && item(login)?.favorite)
    assert.ok(item(login)?.fields.password === 'ONLY_SYNTHETIC_updated')
    assert.ok(item(login)?.passwordHistory?.some(row => row.password === 'ONLY_SYNTHETIC_password'))
    assert.equal(new Set(vault.items().map(row => row.type)).size, 8)
    console.log('PASS all eight personal types and password history after V2 sign-in')
    assert.equal(count('POST /identity/connect/token'), 3)
    await enter('Search vault', note)
    await click('Move to trash')
    await click('Confirm trash')
    await click('Trash')
    await click('Delete forever')
    await click('Confirm deletion')
    assert.ok(!item(note) && count('DELETE /api/ciphers/:id') === 1)
    console.log('PASS wrong password rejected, sign in again, decrypted records and permanent deletion')
    await exerciseSharing({vault, all, find, click, enter, select, change, item, count, signIn, password, login, locked,
      setFault: modify => { fault = modify }})
    await enter('Search vault', login)
    assert.equal(vault.results().length, 1)
    const syncs = count('GET /api/sync')
    denyUpdate = true
    await click('Unfavorite')
    assert.ok(!denyUpdate && count('GET /api/sync') === syncs)
    locked()
    await signIn(password)
    assert.ok(item(login)?.favorite && item(login).organizationId)
    assert.equal(deadlines.size, 1)
    deadlines.values().next().value()
    await vault.settled()
    await client.applied()
    assert.equal(vault.screen(), 'expired')
    assert.ok(!vault.profile && !vault.items().length && !vault.teams().length && !all('password').length)
    assert.equal(deadlines.size, 0)
    await click('Return to sign in')
    locked()
    console.log('PASS rejected organization write before sync and token deadline both lock the vault')
    await signIn(password)
    await exerciseServerImport({vault, click, enter, select, change, find, item, count, password, signIn, locked,
      setFault: modify => { fault = modify }})
    paused = Promise.withResolvers()
    activate('button', 'Sync now', 'activate', {})
    await Promise.race([paused.promise, vault.settled().then(() => {
      throw Error('Sync ended before reaching the cancellation checkpoint')
    })])
    await client.applied()
    assert.ok(vault.busy())
    await click('Lock vault')
    locked()
    assert.ok(aborted)
    console.log('PASS cancellation during an outstanding sync and lock')
  } catch (error) {
    console.error('Last fixture requests', calls.slice(-5).join(', '))
    throw error
  } finally {
    close()
    assert.equal(closed, 1)
  }
}

const server = spawn(process.platform === 'win32' ? 'python.exe' : 'python3', ['-u', script],
  { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
const exit = once(server, 'exit')
try {
  const [data] = await Promise.race([once(server.stdout, 'data'), exit.then(() => { throw Error('Fixture startup failed') })])
  const port = data.toString().trim()
  assert.match(port, /^[1-9][0-9]{3,4}$/)
  await exercise(port)
} finally {
  server.kill()
  await exit
}
console.log('PASS isolated server teardown')
