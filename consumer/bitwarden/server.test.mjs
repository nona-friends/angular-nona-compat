import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { createTestGui } from '../../test-gui.mjs'
import { exerciseTeamCode } from './copy.test.mjs'
import { checkSsh, checkSshCopies, exerciseSshRestore, generateSsh, sealedSsh } from './ssh-generation.test.mjs'
import { exerciseSends } from './send.test.mjs'
import { exerciseSendLink } from './send-link.test.mjs'
import { exerciseSharing } from './sharing.test.mjs'
import { exerciseMyItems } from './my-items.test.mjs'
import { sessionTest } from './sessions.test.mjs'
import { exerciseServerImport } from './server-import.test.mjs'
import { exerciseSync } from './sync.test.mjs'
import { exerciseBackgroundSync } from './background-sync.test.mjs'
import { authenticatorTest } from './authenticator.test.mjs'
import { deviceVerificationTest } from './device-verification.test.mjs'
import { authLayout } from './auth-layout.test.mjs'
import { SdkRequest, sdkFetch, testOrigin } from './sdk/http.js'

const bundle = await readFile(new URL('../../out/bitwarden/witness.js', import.meta.url), 'utf8')
const script = fileURLToPath(new URL('../../ci/bitwarden-desktop.server.py', import.meta.url))
const password = 'ONLY_SYNTHETIC_master_42'
const note = 'ONLY_SYNTHETIC_note'
const login = 'ONLY_SYNTHETIC_user'
const restored = 'Восстановлено'
const alias = 'desk-test'
const marker = 'ONLY_SYNTHETIC_'
const withDevice = process.argv[2] === '--new-device'
const withAuthenticator = process.argv.includes('--authenticator')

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
  const { gui, all, close, clipboard, shortcut } = createTestGui()
  const calls = []
  let fault, paused, hintReply, denyUpdate = false, denyHint = false, aborted = false, closed = 0
  const signupPath = '/identity/accounts/register/send-verification-email'
  const finishPath = '/identity/accounts/register/finish'
  const recovery = process.argv[2] === '--registration-recovery'
  const background = process.argv[2] === '--background'
  const sessions = process.argv[2] === '--devices' ? sessionTest() : null
  const fiveMinutes = new Map()
  const secondFactor = withDevice ? deviceVerificationTest() : withAuthenticator ? authenticatorTest() : null
  let revisionHandler
  const issued = []
  let signupAlias = 'first-test', signupReply, configReply, denyLogin = recovery
  let captureExpiry = false, signupExpiry
  // The client catches transport errors. Keep a separate failure latch so a
  // malformed request cannot pass a test that expects a rejected response.
  let wireOk = true
  const checkWire = valid => {
    if (!valid) {
      wireOk = false
      throw Error('Unexpected registration request or response')
    }
  }
  // Drive the one-hour token deadline without sleeping or changing SDK time.
  const deadlines = new Map()
  const context = {
    testGui: gui, WebAssembly: undefined, TextEncoder, TextDecoder, Blob, AbortController,
    performance, crypto: { getRandomValues: array => globalThis.crypto.getRandomValues(array) },
    queueMicrotask,
    setTimeout(fn, ms, ...args) {
      if (secondFactor && ms === 120_000) return secondFactor.start(() => fn(...args))
      if (captureExpiry && ms > 240_000 && ms <= 300_000) {
        signupExpiry = () => fn(...args)
        return signupExpiry
      }
      if (background && ms === 300_000) {
        const timer = {}
        fiveMinutes.set(timer, () => fn(...args))
        return timer
      }
      if (!(ms > 3_000_000 && ms <= 3_600_000)) return setTimeout(fn, ms, ...args)
      const handle = {}
      deadlines.set(handle, () => fn(...args))
      return handle
    },
    clearTimeout(handle) {
      if (secondFactor?.stop(handle)) return
      if (handle && handle === signupExpiry) {
        signupExpiry = undefined
        return
      }
      if (!deadlines.delete(handle) && !fiveMinutes.delete(handle)) clearTimeout(handle)
    },
    console: { log(line) { assert.ok(line === 'closed'); closed++ }, error() { assert.fail('Unexpected error log') } },
    process: { platform: process.platform, env: { NONA_BITWARDEN_TEST_PORT: port } },
    async fetch(url, init) {
      assert.ok(url.startsWith('http://127.0.0.1:' + port + '/'))
      assert.equal(init.redirect, 'error')
      const path = new URL(url).pathname
      const headers = new Headers(init.headers)
      const body = init.body ? await new Request(url, init).text() : ''
      // Never include a token, a credential or a raw payload in diagnostics.
      const metadata = url + JSON.stringify([...headers])
      for (const token of issued) {
        checkWire(!metadata.includes(token))
        if (path !== finishPath) checkWire(!body.includes(token))
      }
      checkWire(!body.includes(marker) && !body.includes(password))
      checkWire(sealedSsh(body) && sealedSsh(metadata))
      if (withDevice && path === '/api/accounts/resend-new-device-otp') {
        const reply = secondFactor.inspectResend(body, headers, checkWire, init)
        if (reply) return reply
      }
      if (secondFactor && path === '/identity/connect/token') {
        const reply = secondFactor.inspect(body, headers, checkWire)
        if (reply) return reply
      }
      if (sessions && path === '/identity/connect/token') {
        sessions.login(new URLSearchParams(body).get('deviceIdentifier'), checkWire)
      }
      if (sessions && path.startsWith('/api/devices')) {
        return sessions.request(url, init, headers, body, checkWire)
      }
      const label = init.method + ' ' + path.replace(/[0-9a-f-]{36}/g, ':id')
      calls.push(label)
      if (path === '/api/accounts/revision-date') {
        checkWire(init.method === 'GET' && !body && headers.has('authorization') && !headers.has('cookie'))
        if (revisionHandler) {
          const handle = revisionHandler
          revisionHandler = undefined
          return handle(url, init)
        }
      }
      if (path === '/api/config') {
        checkWire(init.method === 'GET' && !body && !headers.has('cookie') && !headers.has('authorization'))
        if (configReply) {
          const reply = configReply
          configReply = undefined
          return reply
        }
      }
      if (path === signupPath || path === finishPath) {
        checkWire(init.method === 'POST' && !headers.has('authorization') && !headers.has('cookie'))
        let request
        try { request = JSON.parse(body) } catch { checkWire(false) }
        checkWire(request?.email === signupAlias + '@example.invalid')
        if (path === signupPath) {
          checkWire(Object.keys(request).length === 3 && request.name === null &&
            request.receiveMarketingEmails === false)
          if (signupReply) {
            const reply = signupReply
            signupReply = undefined
            return reply
          }
          const response = await fetch(url, init)
          checkWire(response.status === 200)
          const token = await response.clone().json().catch(() => null)
          checkWire(typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) && !issued.includes(token))
          issued.push(token)
          return response
        }
        checkWire(issued.length === 3 && request.emailVerificationToken === issued.at(-1) &&
          request.masterPasswordHint === 'Synthetic reminder')
        delete request.emailVerificationToken
        checkWire(issued.every(token => !JSON.stringify(request).includes(token)))
      }
      if (denyLogin && path === '/identity/connect/token') {
        denyLogin = false
        return Response.json({error: 'invalid_grant', error_description: 'Invalid fixture credentials'}, {status: 400})
      }
      if (init.body) {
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
  const layout = authLayout({ all, find, vault, client, click })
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
    assert.ok(!vault.myItemsId() && !vault.managed())
    assert.equal(deadlines.size, 0)
    assert.ok(!vault.profile && !vault.selected() && !vault.visible().length && !all('textview').length)
  }
  const item = name => vault.items().find(row => row.name === name)
  const count = path => calls.filter(call => call === path).length
  const signIn = async secret => {
    await enter('Test password', secret, 'password')
    await click('Sign in')
  }
  const expireSession = async () => {
    assert.equal(deadlines.size, 1)
    deadlines.values().next().value()
    await vault.settled()
    await client.applied()
    assert.equal(vault.screen(), 'expired')
    await layout.header('authentication-timeout', 'Authentication timeout')
    assert.ok(!vault.profile && !vault.items().length && !vault.teams().length && !all('password').length)
    assert.equal(deadlines.size, 0)
    await click('Return to sign in')
    locked()
  }
  try {
    exerciseSync(context.parseSync)
    console.log('PASS strict sync schema, personal types, team roles, permissions and cross-team references')
    await vault.settled()
    await client.applied()
    assert.equal(count('GET /api/config'), 1)
    assert.ok(find('button', 'Register on test server'))
    for (const [configuration, state] of [
      [{disableUserRegistration: true, enableEmailVerification: false}, 'disabled'],
      [{disableUserRegistration: false, enableEmailVerification: true}, 'disabled'],
      [{disableUserRegistration: false}, 'unknown'],
      [{disableUserRegistration: 'false', enableEmailVerification: false}, 'unknown'],
      [null, 'unknown'],
    ]) {
      configReply = configuration ? Response.json({settings: configuration}) : Response.json({}, {status: 503})
      await click('Refresh server settings')
      assert.equal(vault.signupState(), state)
      assert.ok(!configReply && !find('button', 'Register on test server'))
      vault.choose('', 'register')
      assert.equal(vault.screen(), 'start')
      await click('Sign in to test server')
      assert.ok(find('password', 'Test password') && !find('button', 'Create test account'))
      await click('Back to profiles')
    }
    await click('Refresh server settings')
    assert.equal(vault.signupState(), 'enabled')
    console.log('PASS anonymous server settings, disabled or unavailable signup and independent sign-in')
    await click('Sign in to test server')
    await enter('Profile alias', 'unknown')
    await enter('Test password', password, 'password')
    await layout.header('login', 'Log in to Bitwarden', 'Create test account', true)
    assert.equal(find('entry', 'Profile alias').props.text, 'unknown')
    await enter('Test password', password, 'password')
    await click('Get password hint')
    await layout.header('hint', 'Request password hint', null, true)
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
    const openSignup = async () => {
      await click('Register on test server')
      assert.ok(find('entry', 'Registration alias') && !all('password').length)
      assert.ok(!find('button', 'Continue registration').props.enabled)
    }
    const continueSignup = async () => {
      const previous = count('POST ' + signupPath)
      await click('Continue registration')
      assert.equal(count('POST ' + signupPath), previous + 1)
      assert.equal(count('POST ' + finishPath), 0)
      assert.ok(wireOk && !vault.profile)
    }
    await openSignup()
    await enter('Registration alias', 'user@example.invalid')
    assert.equal(find('button', 'Continue registration').props.enabled, false)
    await click('Back to profiles')
    await openSignup()
    await enter('Registration alias', signupAlias)
    await layout.header('signup', 'Create account', 'Already registered? Sign in')
    assert.equal(find('entry', 'Registration alias').props.text, signupAlias)
    await click('Already registered? Sign in')
    locked()
    assert.ok(find('entry', 'Profile alias').props.text === signupAlias)
    assert.equal(count('POST ' + signupPath), 0)
    await enter('Profile alias', 'revised-alias')
    await enter('Test password', password, 'password')
    await layout.header('login', 'Log in to Bitwarden', 'Create test account', true)
    assert.equal(find('entry', 'Profile alias').props.text, 'revised-alias')
    await enter('Profile alias', '')
    await layout.header('login', 'Log in to Bitwarden', 'Create test account', true)
    assert.ok(!find('entry', 'Profile alias').props.text)
    await enter('Test password', password, 'password')
    await click('Create test account')
    assert.ok(find('entry', 'Registration alias') && !all('password').length)
    await enter('Registration alias', signupAlias)
    for (const [reply, needsMail] of [
      [new Response(null, {status: 204}), true],
      [Response.json(null), true],
      [Response.json({}), false],
      [Response.json('short'), false],
      [Response.json('!'.repeat(43)), false],
      [Response.json('a'.repeat(257)), false],
      [new Response('{', {headers: {'Content-Type': 'application/json'}}), false],
      [Response.json({}, {status: 503}), false],
    ]) {
      signupReply = reply
      await continueSignup()
      assert.ok(!signupReply && !issued.length && !vault.registration && !all('password').length)
      assert.ok(find('entry', 'Registration alias') && find('button', 'Continue registration').props.enabled)
      if (needsMail) assert.ok(vault.alert().includes('requires email verification'))
      else assert.ok(vault.alert().startsWith('Could not start registration.'))
    }
    const finishForm = async () => {
      await continueSignup()
      const field = find('entry', 'Profile alias')
      assert.ok(field && field.props.enabled === false && field.props.text === signupAlias)
      assert.ok(!find('password', 'Test password').props.text && !find('password', 'Confirm test password').props.text)
      assert.ok(!find('toggle', 'Add synthetic password hint').props.checked)
    }
    captureExpiry = true
    await finishForm()
    await layout.header('finish-signup', 'Set a strong password')
    assert.equal(issued.length, 1)
    await enter('Test password', password, 'password')
    const expiredCallback = signupExpiry
    assert.equal(typeof expiredCallback, 'function')
    // A registration can expire with the local account switcher open.
    vault.recent.set(['other-test'])
    await client.applied()
    await click('Switch account')
    assert.ok(vault.switchMenu() && find('button', 'Switch to other-test'))
    expiredCallback()
    await client.applied()
    assert.ok(!vault.switchMenu() && !find('button', 'Switch to other-test'))
    vault.switchProfile('other-test')
    assert.equal(vault.screen(), 'signup')
    vault.recent.set([])
    assert.ok(!signupExpiry && !vault.registration && find('entry', 'Registration alias') && !all('password').length)
    assert.equal(count('POST ' + finishPath), 0)
    await enter('Registration alias', signupAlias)
    await finishForm()
    const cancelledCallback = signupExpiry
    assert.equal(typeof cancelledCallback, 'function')
    await enter('Test password', password, 'password')
    await enter('Confirm test password', password, 'password')
    await change('Add synthetic password hint', true)
    await click('Change registration alias')
    assert.ok(!signupExpiry)
    assert.ok(find('entry', 'Registration alias') && !all('password').length && !vault.registration)
    if (process.argv.includes('--switch-challenge')) {
      assert.ok(withDevice && withAuthenticator)
      // Create a real isolated profile through the app. Its lock timer is
      // unrelated to the registration deadline captured by the fixture.
      captureExpiry = false
      await click('Back to profiles')
      await click('Create test profile')
      await enter('Profile alias', 'switch-fixture')
      await enter('Test password', 'ONLY_SYNTHETIC_local_switch', 'password')
      await enter('Confirm test password', 'ONLY_SYNTHETIC_local_switch', 'password')
      await click('Create profile')
      await click('Lock vault')
      await click('Back to profiles')
      assert.ok(!vault.profile && vault.recent().length === 1 && vault.recent()[0] === 'switch-fixture')
      await openSignup()
      captureExpiry = true
    }
    signupAlias = alias
    await enter('Registration alias', signupAlias)
    await finishForm()
    captureExpiry = false
    assert.equal(issued.length, 3)
    cancelledCallback()
    await client.applied()
    assert.ok(vault.registration && find('entry', 'Profile alias').props.text === alias)
    console.log('PASS registration navigation, rejected replies and replacement of the pending signup')
    const hintText = () => all('text').some(node => node.props.text.includes('Synthetic reminder'))
    assert.ok(!hintText())
    await change('Add synthetic password hint', true)
    assert.ok(hintText())
    await enter('Test password', 'Synthetic reminder', 'password')
    await enter('Confirm test password', 'Synthetic reminder', 'password')
    assert.equal(find('button', 'Register and sign in').props.enabled, false)
    assert.equal(count('POST /identity/accounts/register/finish'), 0)
    await enter('Test password', password, 'password')
    await enter('Confirm test password', password, 'password')
    const starts = count('POST ' + signupPath)
    if (secondFactor) {
      await secondFactor.exercise({ activate, all, client, vault, close, locked, find, count, click, enter,
        password, alias, finishPath, deadlines, layout })
      assert.ok(!signupExpiry && !vault.registration && count('POST ' + signupPath) === starts)
      return
    }
    await click('Register and sign in')
    assert.ok(!vault.registration && !signupExpiry)
    assert.equal(vault.signupState(), 'disabled')
    assert.ok(!find('button', 'Create test account'))
    if (recovery) {
      assert.ok(!denyLogin && count('POST ' + finishPath) === 1 && count('GET /api/sync') === 0)
      locked()
      assert.ok(find('entry', 'Profile alias').props.text === alias)
      await signIn(password)
      assert.equal(count('POST /identity/connect/token'), 2)
    }
    assert.equal(count('POST ' + signupPath), starts)
    assert.ok(find('button', 'Sync now') && !vault.items().length)
    assert.ok(!find('button', 'Bulk actions') && !find('button', 'Export vault'))
    assert.ok(count('POST /identity/accounts/register/finish') === 1 && count('GET /api/sync') === 1)
    console.log('PASS SDK V2 registration, password login, unlock and empty sync')
    assert.ok(find('button', 'Shared folders') && find('button', 'Send') && !find('button', 'Switch account'))
    await click('Hide navigation')
    assert.ok(!find('button', 'Shared folders') && !find('button', 'Send'))
    assert.ok(find('button', 'Sync now') && find('button', 'Lock vault'))
    await click('Show navigation')
    assert.ok(find('button', 'Shared folders') && find('button', 'Send') && !find('button', 'Switch account'))
    console.log('PASS server list keeps sync and lock outside the collapsible navigation')
    const sshName = 'ONLY_SYNTHETIC_SSH key'
    async function addItems(types) {
      let ssh
      for (const type of types) {
        await click('New item')
        await click(type)
        await enter('Name', 'ONLY_SYNTHETIC_' + type)
        if (type === 'SSH key') {
          ssh = await generateSsh({ client, click, dispatch, find, all, clipboard })
          fault = data => checkWire(sealedSsh(JSON.stringify(data.ciphers)))
        }
        await click('Save')
        assert.ok(item('ONLY_SYNTHETIC_' + type), 'Could not save ' + type)
        if (type === 'SSH key') {
          assert.ok(!fault && wireOk, 'Missing sealed SSH sync after save')
          checkSsh(ssh, item(sshName))
        }
      }
      return ssh
    }
    if (process.argv[2] === '--history') {
      const session = vault.generatorHistory.session()
      assert.ok(!session.persistent && !session.list().length)
      const before = calls.length
      await click('Generator')
      await click('Regenerate')
      await click('Generator history')
      assert.ok(find('password', 'History password 2'))
      assert.equal(calls.length, before, 'Generator made a service request')
      await click('Lock vault')
      locked()
      assert.equal(session.list().length, 0)
      await signIn(password)
      const fresh = vault.generatorHistory.session()
      assert.ok(fresh !== session && !fresh.list().length)
      console.log('PASS generator history stays in this isolated service session and clears on lock')
      return
    }
    if (process.argv[2] === '--ssh') {
      const expected = await addItems(['SSH key'])
      assert.equal(await vault.testSshRequest(item(sshName).id), false)
      await click('Lock vault')
      locked()
      await signIn(password)
      checkSsh(expected, item(sshName))
      console.log('PASS synthetic SSH key persistence across encrypted server sync and sign-in')
      await exerciseSshRestore({ vault, click, enter, unlock: signIn, locked }, password, sshName, expected)
      assert.ok(count('POST /api/ciphers/import') === 1 && wireOk)
      return
    }
    if (sessions) {
      await sessions.exercise({vault, client, all, find, click, activate, enter, select, signIn, password, locked})
      return
    }
    if (process.argv[2] === '--my-items') {
      await exerciseMyItems({ vault, all, find, click, enter, select, change, item, count, signIn, password, locked,
        setFault: modify => { fault = modify } })
      return
    }
    if (process.argv[2] === '--team-code') {
      await exerciseTeamCode({vault, client, click, enter, find, item, clipboard, shortcut, locked,
        nextSnapshot: configure => { fault = configure }})
      return
    }
    if (process.argv[2] === '--send-link') {
      await exerciseSendLink({ bundle, port, vault, click, enter, change, find, locked })
      return
    }
    if (background) {
      await exerciseBackgroundSync({vault, client, fiveMinutes, click, enter, activate, item, count,
        find, locked, signIn, password, onRevision: handler => { revisionHandler = handler }})
      return
    }
    if (process.argv[2] === '--registration' || recovery) {
      if (recovery) await expireSession()
      else await click('Lock vault')
      locked()
      layout.check('lock', 'Your vault is locked')
      console.log('PASS original anonymous layout with projected actions, headers and read-only lock hostname')
      if (recovery) console.log('PASS login recovery after registration without a second registration')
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
    await click('Copy password from ' + login)
    assert.ok(vault.screen() === 'list' && vault.alert().includes('Sync') && !clipboard.length,
      'Pending server writes must block copying from a stale snapshot')
    await click('Sync now')
    assert.ok(item(note)?.notes === restored && vault.items().length === 2)
    await click('Copy password from ' + login)
    await click('Copy password')
    assert.ok(clipboard.length === 1 && clipboard.at(-1) === 'ONLY_SYNTHETIC_updated')
    console.log('PASS copy unavailable until a lost write reply has been reconciled')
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
    const ssh = await addItems(remaining)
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
    checkSsh(ssh, item(sshName))
    console.log('PASS server SDK SSH generation, replacement, encrypted sync and V2 reopen')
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
    await expireSession()
    console.log('PASS rejected organization write before sync and token deadline both lock the vault')
    await signIn(password)
    const originalKeyId = item(sshName).id
    await exerciseServerImport({vault, click, enter, select, change, dispatch, find, item, count, password, signIn, locked,
      setFault: modify => { fault = modify }})
    checkSshCopies(ssh, vault.items(), sshName, originalKeyId)
    console.log('PASS original and restored SSH key after V2 batch import and new sign-in')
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
    if (!closed) close()
    if (secondFactor) await vault.settled()
    assert.equal(closed, 1)
    assert.equal(fiveMinutes.size, 0)
    assert.ok(wireOk, 'Registration protocol check failed')
  }
}

const server = spawn(process.platform === 'win32' ? 'python.exe' : 'python3', ['-u', script,
  ...(withDevice ? ['--new-device'] : []), ...(withAuthenticator ? ['--authenticator'] : [])],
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
