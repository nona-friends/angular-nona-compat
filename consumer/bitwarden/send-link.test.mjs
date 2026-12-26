import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { createTestGui } from '../../test-gui.mjs'

// A second application starts without a profile or access to the owner's
// fetch adapter. Only the exact test link crosses the two UI contexts.
export async function exerciseSendLink({bundle, port, vault, click, enter, change, find, locked}) {
  const name = 'ONLY_SYNTHETIC_link'
  const message = 'ONLY_SYNTHETIC_message\nВторая строка'
  const note = 'ONLY_SYNTHETIC_private'
  await click('Send')
  await click('New text Send')
  await enter('Send name', name)
  await enter('Send text', message, 'textview')
  await change('Hide text by default', true)
  await click('Private note')
  await enter('Private sender note', note, 'textview')
  await click('Access options')
  await enter('Maximum access count', '2')
  await click('Save Send')
  const current = () => vault.sends().find(row => row.name === name)
  assert.ok(current()?.id && !current().key && !current().accessId)
  await click(name)
  await click('Show test link')
  const field = find('textview', 'Test Send link')
  assert.ok(field && field.props.editable === false, 'No isolated link')
  const link = field.props.text
  const origin = 'http://127.0.0.1:' + port
  const [accessId, key] = link.slice((origin + '/#/send/').length).split('/')
  assert.ok(link.startsWith(origin + '/#/send/') && key?.length === 22 && accessId?.length === 22)
  await click('Hide link')
  assert.ok(field.disposed && !vault.displayedLink() && !find('textview', 'Test Send link'))
  assert.ok(!find('textview', 'Send text') && find('button', 'Edit Send'))
  console.log('PASS owner requests a local Send link without adding the key to editor data')

  const receiver = createTestGui()
  const config = Promise.withResolvers()
  let configSignal
  let grants = 0, reads = 0, closed = 0, failedWire = false, grant, pause, aborted = false
  const check = ok => {
    if (!ok) {
      failedWire = true
      throw Error('Unexpected recipient transport')
    }
  }
  const context = {
    testGui: receiver.gui, WebAssembly: undefined, TextEncoder, TextDecoder, Blob, AbortController,
    crypto: { getRandomValues: array => globalThis.crypto.getRandomValues(array) },
    performance, queueMicrotask, setTimeout, clearTimeout,
    process: {platform: process.platform, env: {NONA_BITWARDEN_TEST_PORT: port}},
    console: {log(line) {check(line === 'closed'); closed++}, error() {check(false)}},
    async fetch(url, init) {
      const headers = new Headers(init.headers)
      const body = init.body ? await new Request(url, init).text() : ''
      const wire = url + JSON.stringify([...headers]) + body
      check(!wire.includes(key) && !wire.includes('ONLY_SYNTHETIC_') && !wire.includes('#') &&
        !headers.has('cookie') && init.redirect === 'error')
      if (url === origin + '/api/config') {
        check(init.method === 'GET' && !headers.has('authorization') && !body)
        configSignal = init.signal
        await config.promise
        return fetch(url, init)
      }
      check(init.method === 'POST')
      if (url === origin + '/identity/connect/token') {
        const form = new URLSearchParams(body)
        check(!headers.has('authorization') && form.get('grant_type') === 'send_access' &&
          form.get('scope') === 'api.send.access' && form.get('client_id') === 'send' &&
          form.get('send_id') === accessId && Array.from(form.keys()).length === 4)
        grants++
        if (pause) {
          pause.resolve()
          return new Promise((_, reject) => init.signal.addEventListener('abort', () => {
            aborted = true
            reject(Error('Recipient closed'))
          }, {once: true}))
        }
        const result = await fetch(url, init)
        grant = result.ok ? (await result.clone().json()).access_token : undefined
        return result
      }
      check(url === origin + '/api/sends/access' && !body && grant &&
        headers.get('authorization') === 'Bearer ' + grant)
      reads++
      const result = await fetch(url, init)
      const received = await result.clone().json()
      check(result.ok && received.id === accessId && received.text.hidden === true &&
        !JSON.stringify(received).includes('ONLY_SYNTHETIC_') &&
        !['notes', 'key', 'email', 'creatorIdentifier', 'accessId'].some(k => k in received))
      const replay = await fetch(url, init)
      check(replay.status === 401)
      await replay.arrayBuffer()
      grant = undefined
      return result
    },
  }
  runInNewContext(bundle, context)
  const client = await context.desktopReady
  const app = client.instance
  const get = (kind, label) => receiver.all(kind).find(node => node.props.accessibleName === label)
  const apply = async () => {await app.settled(); await client.applied()}
  const dispatch = async (kind, label, event, data = {}) => {
    const widget = get(kind, label)
    assert.ok(widget && widget.props.enabled !== false, 'Unavailable recipient control ' + label)
    widget.events.get(event)(data)
    await apply()
  }
  const press = label => dispatch('button', label, 'activate')
  const fill = value => dispatch('password', 'Test Send link', 'input', {text: value})
  const hidden = () => assert.ok(!get('textview', 'Send text') && !receiver.all('textview').length)
  try {
    // Cancelling the recipient must not disrupt an independent startup read.
    await client.applied()
    assert.ok(configSignal && app.signupState() === 'checking')
    get('button', 'Open Send link').events.get('activate')({})
    await client.applied()
    get('button', 'Back to start').events.get('activate')({})
    await client.applied()
    assert.ok(!configSignal.aborted && app.screen() === 'start')
    config.resolve()
    await apply()
    assert.ok(app.signupState() !== 'unknown')
    assert.ok(!app.profile && !app.alias() && !context.window && !context.document)
    await press('Open Send link')
    for (const invalid of [link + '?query', link + ' ', link.replace('127.0.0.1', 'localhost'),
      link.replace('127.0.0.1', 'example.invalid@127.0.0.1'), link.slice(0, -1), link.slice(0, -1) + '!']) {
      await fill(invalid)
      await press('Open Send')
      assert.ok(!get('password', 'Test Send link').props.text && app.alert() && !app.alert().includes(key))
    }
    assert.ok(!grants && !reads && !app.receivedSend())
    await fill(link)
    await dispatch('password', 'Test Send link', 'activate')
    assert.ok(grants === 1 && reads === 1 && app.receivedSend()?.name === name)
    hidden()
    await press('Show text')
    const visible = get('textview', 'Send text')
    assert.ok(visible?.props.text === message && visible.props.editable === false)
    assert.ok(!JSON.stringify(app.receivedSend()).includes(note))
    await press('Hide text')
    assert.ok(visible.disposed)
    hidden()
    await press('Open another Send')
    assert.ok(!app.receivedSend() && !get('password', 'Test Send link').props.text)
    console.log('PASS isolated SDK recipient, exact origin, key kept off the wire, hidden multiline text and grant replay rejection')

    await click('Back to Sends')
    await click('Back to vault')
    await click('Sync now')
    assert.equal(current().accessCount, 1)
    await click('Send')
    for (const disabled of [true, false]) {
      await click(name)
      await click('Edit Send')
      await click('Access options')
      await change('Disable Send', disabled)
      await click('Save Send')
      assert.ok(current().disabled === disabled && current().accessCount === 1)
      await fill(link)
      await press('Open Send')
      if (disabled) {
        assert.ok(reads === 1 && !app.receivedSend() && app.alert())
      } else {
        assert.ok(reads === 2 && app.receivedSend()?.name === name)
        hidden()
        await press('Open another Send')
      }
    }
    await fill(link)
    await press('Open Send')
    assert.ok(grants === 4 && reads === 2 && app.alert() && !app.receivedSend())
    await click('Back to vault')
    await click('Sync now')
    assert.equal(current().accessCount, 2)
    await click('Send')
    await click(name)
    assert.equal(find('button', 'Show test link').props.enabled, false)
    await click('Lock vault')
    locked()
    assert.ok(!vault.displayedLink())
    await press('Back to start')
    assert.ok(app.screen() === 'start' && !app.receivedSend() && !app.alert())
    console.log('PASS disabled Send, preserved access count, enforced access limit, sync and account lock')

    await press('Open Send link')
    await fill(link)
    pause = Promise.withResolvers()
    get('button', 'Open Send').events.get('activate')({})
    await Promise.race([pause.promise, app.settled().then(() => {throw Error('Missing recipient request')})])
    receiver.close()
    await app.settled()
    assert.ok(aborted && !app.receivedSend() && !app.alert())
    console.log('PASS closing the anonymous recipient aborts an outstanding token request')
  } finally {
    config.resolve()
    if (!closed) receiver.close()
    assert.ok(closed === 1 && !failedWire)
  }
}
