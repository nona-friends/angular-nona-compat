import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { createTestGui } from '../../test-gui.mjs'

const bundle = await readFile(new URL('../../out/bitwarden/witness.js', import.meta.url), 'utf8')
const script = fileURLToPath(new URL('../../ci/bitwarden-desktop.server.py', import.meta.url))
const fixtures = []
class CheckFailure extends Error {}
function check(condition, message) {
  if (!condition) throw new CheckFailure(message)
}

async function startFixture() {
  const child = spawn(process.platform === 'win32' ? 'python.exe' : 'python3', ['-B', '-u', script],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  const closed = new Promise(resolve => child.once('close', resolve))
  fixtures.push({ child, closed })
  const lines = createInterface({ input: child.stdout })
  let timer
  try {
    const [port] = await Promise.race([
      once(lines, 'line'),
      closed.then(() => []),
      new Promise(resolve => {
        child.once('error', () => resolve([]))
        timer = setTimeout(() => resolve([]), 10_000)
      }),
    ])
    check(/^[1-9][0-9]{3,4}$/.test(port) && +port >= 1024 && +port <= 65535, 'Fixture startup failed')
    return port
  } finally {
    clearTimeout(timer)
    lines.close()
  }
}

function stopFixtures() {
  for (const { child } of fixtures) {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill()
  }
}

async function exercise(first, second) {
  check(first !== second, 'Expected distinct loopback fixtures')
  const origins = [first, second].map(port => 'http://127.0.0.1:' + port)
  const labels = ['Local A · 127.0.0.1:' + first, 'Local B · 127.0.0.1:' + second]
  const alias = 'environment-b'
  const password = 'ONLY_SYNTHETIC_environment_42'
  const config = '/api/config'
  const begin = '/identity/accounts/register/send-verification-email'
  const finish = '/identity/accounts/register/finish'
  const token = '/identity/connect/token'
  const hint = '/api/accounts/password-hint'
  const prelogin = '/identity/accounts/prelogin/password'
  const sync = '/api/sync?excludeDomains=true'
  const reads = new Set(['/api/accounts/profile', '/api/accounts/revision-date', sync])
  const writes = new Set([begin, finish, token, hint, prelogin])
  const configs = [0, 0]
  const calls = new Map()
  const count = path => calls.get(path) ?? 0
  let selected = 0, closed = 0, clean = true, preloginRejected = false
  let delayedConfig
  const { gui, all, close } = createTestGui()

  // The app catches transport failures. Latch any unexpected request before
  // forwarding it, even if the UI then displays the expected error state.
  async function checkedFetch(url, init) {
    const origin = origins[selected]
    const path = url.slice(origin.length)
    try {
      check(url.startsWith(origin + '/') && init.redirect === 'error', 'Unexpected request destination')
      const headers = new Headers(init.headers)
      check(!headers.has('cookie') && !headers.has('host') && !JSON.stringify([...headers]).includes(password),
        'Unexpected request headers')
      if (path === config) {
        check(init.method === 'GET' && init.body == null && headers.keys().next().done,
          'Configuration request carried account data')
        configs[selected]++
      } else {
        // Fixture A may receive only an anonymous config read. All identity,
        // password hint and authenticated requests belong exclusively to B.
        check(selected === 1, 'Account request attempted on the first fixture')
        if (reads.has(path)) {
          check(init.method === 'GET' && headers.has('authorization'), 'Missing authenticated read')
        } else {
          check(writes.has(path) && init.method === 'POST' && !headers.has('authorization'),
            'Unexpected account operation')
          const body = await new Request(url, init).text()
          check(!body.includes(password), 'Unprotected password on the wire')
          if (path === begin || path === finish || path === hint || path === prelogin) {
            const data = JSON.parse(body)
            check(data.email === alias + '@example.invalid', 'Wrong fixture identity')
            if (path === finish) check(data.masterPasswordHint === 'Synthetic reminder', 'Missing test hint')
            if (path === hint) check(Object.keys(data).length === 1, 'Unexpected hint data')
          }
        }
        calls.set(path, count(path) + 1)
      }
    } catch {
      clean = false
      throw new CheckFailure('Unexpected fixture request')
    }
    // Deliberately complete one fixture read even if the active form changes.
    // Exercise the SDK boundary against a late response after cancellation.
    if (path === config && delayedConfig) {
      const delayed = delayedConfig
      delayedConfig = undefined
      const response = await fetch(url, { ...init, signal: undefined })
      delayed.started.resolve(init.signal)
      await delayed.release.promise
      return response
    }
    const response = await fetch(url, init)
    if (path === prelogin && count(finish) === 0) preloginRejected = response.status === 400
    return response
  }

  const context = {
    testGui: gui, WebAssembly: undefined, TextEncoder, TextDecoder, Blob, AbortController,
    performance, queueMicrotask, setTimeout, clearTimeout,
    crypto: { getRandomValues: bytes => globalThis.crypto.getRandomValues(bytes) },
    process: { platform: process.platform, env: {
      NONA_BITWARDEN_TEST_PORT: first, NONA_BITWARDEN_TEST_ALT_PORT: second,
    } },
    console: {
      log(line) { if (line === 'closed') closed++; else clean = false },
      error() { clean = false },
    },
    fetch: checkedFetch,
  }
  runInNewContext(bundle, context)
  const client = await context.desktopReady
  const vault = client.instance
  const find = (kind, name) => all(kind).find(node => node.props.accessibleName === name)
  const settle = async () => {
    await vault.settled()
    await client.applied()
    check(clean, 'Unexpected transport or application diagnostic')
  }
  const dispatch = async (kind, name, event, data) => {
    const node = find(kind, name)
    check(node && node.props.enabled !== false && node.events.has(event), 'Unavailable control: ' + name)
    node.events.get(event)(data)
    await settle()
  }
  const click = name => dispatch('button', name, 'activate', {})
  const enter = (name, text, kind = 'entry') => dispatch(kind, name, 'input', { text })
  const selector = () => find('dropdown', 'Test environment')
  function picker() {
    const node = selector()
    check(node && node.props.enabled !== false, 'Environment selection unavailable')
    const { items, selectedId } = node.props
    check(items.length === 2 && labels.every(label => items.some(option => option.label === label)),
      'Environment choices do not match the two fixtures')
    check(items.find(option => option.id === selectedId)?.label === labels[selected], 'Wrong selected environment')
    return node
  }
  const change = index => {
    const dropdown = picker()
    const choice = dropdown.props.items.find(option => option.label === labels[index])
    selected = index
    dropdown.events.get('change')({ selectedId: choice.id })
  }
  const switchTo = async (index, beforeFrame) => {
    const before = configs[index]
    change(index)
    beforeFrame?.()
    await settle()
    picker()
    check(configs[index] === before + 1, 'Missing configuration refresh after switch')
    check(!vault.alert(), 'Error message survived an environment switch')
  }
  const blankLogin = () => {
    check(find('entry', 'Profile alias')?.props.text === '' && find('password', 'Test password')?.props.text === '',
      'Login draft survived an environment switch')
    check(find('button', 'Sign in')?.props.enabled === false, 'Blank sign-in unexpectedly enabled')
  }
  try {
    await settle()
    for (const name of ['window', 'document', 'Request', 'Response', 'Headers']) {
      check(context[name] === undefined, 'Unexpected browser global')
    }
    check(configs[0] === 1 && configs[1] === 0, 'Unexpected initial configuration')
    await click('Sign in to test server')
    await enter('Profile alias', 'draft-a')
    await enter('Test password', 'unused-test-draft', 'password')
    const lateName = find('entry', 'Profile alias').events.get('input')
    const lateSecret = find('password', 'Test password').events.get('input')
    const lateSubmit = find('button', 'Sign in').events.get('activate')
    await switchTo(1, () => {
      lateName({ text: 'draft-a' })
      lateSecret({ text: 'unused-test-draft' })
      lateSubmit({})
    })
    check(!calls.size, 'Retired login submitted to the new server')
    blankLogin()

    // A real failed login against the still-empty second service produces
    // an error. A subsequent switch must discard the error and the new draft.
    await enter('Profile alias', alias)
    await enter('Test password', password, 'password')
    await click('Sign in')
    check(preloginRejected && vault.alert() && !vault.profile && count(prelogin) === 1 && count(token) === 0,
      'Missing pre-registration rejection')
    await enter('Test password', password, 'password')
    await switchTo(0)
    blankLogin()
    await enter('Profile alias', 'draft-a')
    await click('Get password hint')
    check(find('entry', 'Hint account alias')?.props.text === 'draft-a', 'Hint draft missing')
    const lateAlias = find('entry', 'Hint account alias').events.get('input')
    const lateHint = find('button', 'Request hint').events.get('activate')
    await switchTo(1, () => {
      lateAlias({ text: 'retired-a' })
      lateHint({})
    })
    check(count(hint) === 0, 'Retired hint submitted to the new server')
    check(find('entry', 'Hint account alias')?.props.text === '' &&
      find('button', 'Request hint')?.props.enabled === false, 'Hint draft survived a switch')
    await enter('Hint account alias', 'new-draft')
    check(vault.hintAlias() === 'new-draft' && find('button', 'Request hint')?.props.enabled,
      'Active hint form stopped accepting input')
    await enter('Hint account alias', '')
    await click('Cancel')
    blankLogin()
    const loginPicker = picker()
    const stale = loginPicker.events.get('change')
    const oldId = loginPicker.props.items.find(option => option.label === labels[0]).id
    async function lockedEnvironment() {
      check(!selector() || selector().props.enabled === false, 'Environment editable during an account session')
      const before = configs[0] + configs[1]
      stale({ selectedId: oldId })
      await settle()
      check(configs[0] + configs[1] === before, 'Retired selector changed the environment')
    }
    await click('Create test account')
    await enter('Registration alias', alias)
    await click('Continue registration')
    await dispatch('toggle', 'Add synthetic password hint', 'change', { checked: true })
    await enter('Test password', password, 'password')
    await enter('Confirm test password', password, 'password')
    await click('Register and sign in')
    check(vault.profile && vault.screen() === 'list' && count(begin) === 1 && count(finish) === 1 &&
      count(token) === 1 && count(sync) === 1, 'Registration and initial sync on B failed')
    await lockedEnvironment()
    await click('Sync now')
    check(count(sync) === 2, 'Manual sync did not stay on B')
    await click('Lock vault')
    check(!vault.profile && vault.alias() === alias, 'Missing locked identity')
    await lockedEnvironment()
    await click('Get password hint')
    await lockedEnvironment()
    const lockedAlias = find('entry', 'Hint account alias')
    check(lockedAlias?.props.enabled === false && lockedAlias.props.text === alias, 'Wrong locked hint identity')
    await click('Request hint')
    check(count(hint) === 1 && vault.alert().startsWith('Request accepted.') && !vault.profile &&
      vault.screen() === 'account' && find('button', 'Sign in'), 'Locked hint request on B failed')
    await lockedEnvironment()
    await click('Back to profiles')
    await click('Sign in to test server')
    picker()
    check(!find('button', 'Create test account'), 'Registration unexpectedly available on B')
    await switchTo(0)
    check(vault.signupState() === 'enabled' && find('button', 'Create test account'), 'A should still be empty')
    await switchTo(1)
    check(vault.signupState() === 'disabled' && !find('button', 'Create test account'), 'B lost its account')
    const delayed = delayedConfig = { started: Promise.withResolvers(), release: Promise.withResolvers() }
    change(0)
    const pending = vault.settled()
    try {
      const signal = await Promise.race([delayed.started.promise, pending.then(() => null)])
      check(signal, 'Expected a held configuration read')
      await client.applied()
      check(vault.signupState() === 'checking', 'Expected pending configuration')
      await switchTo(1)
      check(signal.aborted, 'Previous configuration remained active')
    } finally {
      delayed.release.resolve()
      await pending
    }
    await settle()
    check(vault.signupState() === 'disabled' && !find('button', 'Create test account'), 'Late config replaced server B policy')
  } finally {
    close()
    await vault.settled()
    check(clean && closed === 1, 'Desktop teardown failed')
  }
}

process.once('exit', stopFixtures)
try {
  const first = await startFixture()
  const second = await startFixture()
  await exercise(first, second)
} catch (error) {
  if (error instanceof CheckFailure) throw error
  throw new CheckFailure('Isolated Desktop environment scenario failed')
} finally {
  stopFixtures()
  await Promise.all(fixtures.map(fixture => fixture.closed))
  process.off('exit', stopFixtures)
}
console.log('PASS two isolated environments, login and hint resets, registration, locked routing and teardown')
