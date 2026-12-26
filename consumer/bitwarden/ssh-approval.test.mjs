import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { createTestGui } from '../../test-gui.mjs'

const { gui, all, close, clipboard, focused } = createTestGui()
let closed = 0
const noKey = props => {
  for (const text of [props.text, props.accessibleName]) {
    assert.ok(!text?.includes('OPENSSH PRIVATE KEY'), 'Unexpected key material in the approval flow')
  }
}
class Inspect extends gui.Element {
  constructor(kind, props, children) {
    noKey(props)
    super(kind, props, children)
  }
  update(props) { noKey(props); super.update(props) }
}
const context = {
  testGui: { ...gui, Element: Inspect }, performance, queueMicrotask, setTimeout, clearTimeout,
  crypto: { getRandomValues: array => globalThis.crypto.getRandomValues(array) },
  WebAssembly: undefined, TextEncoder, TextDecoder,
  console: {
    log(line) { if (line !== 'closed') throw Error('Unexpected log'); closed++ },
    error() { throw Error('Unexpected Angular error') },
  },
}
const source = await readFile(new URL('../../out/bitwarden/witness.js', import.meta.url), 'utf8')
runInNewContext(source, context)
const client = await context.desktopReady
const vault = client.instance
const find = (kind, name) => all(kind).find(el => el.props.accessibleName === name)
const seen = label => all('text').some(el => el.props.text.includes(label))
const dispatch = async (kind, name, event, data) => {
  const el = find(kind, name)
  assert.ok(el && el.props.enabled !== false, 'Missing control ' + name)
  el.events.get(event)(data)
  await client.applied()
}
const click = name => dispatch('button', name, 'activate', {})
const input = (name, text) => dispatch('entry', name, 'input', { text })
const request = 'Test SSH request for Example SSH'
const denied = 'Test request denied.'
const allowed = 'Test request authorized. Nothing was signed.'

try {
  await click('Start sample session')
  await click('New item')
  await click('SSH key')
  await input('Name', 'Example SSH')
  await click('Generate SSH key')
  assert.ok(find('entry', 'Public key').props.text.startsWith('ssh-ed25519 '))
  assert.ok(find('entry', 'Key fingerprint').props.text.startsWith('SHA256:'))
  assert.ok(!find('textview', 'Private key'))
  const editor = vault.editor()
  await click('Save')
  assert.ok(!editor.draft.fields.privateKey)
  editor.generateSshKey()
  assert.ok(!editor.draft.fields.privateKey)
  await input('Search vault', 'Example SSH')
  const items = vault.items()
  const key = vault.visible()[0]
  assert.ok(key && key.fields.privateKey && vault.canTestSsh(key))
  for (const invalid of [{ deleted: true }, { archived: true }, { reprompt: true }, { organizationId: 'test' },
    { type: 1 }, { fields: {} }]) {
    vault.items.set([{ ...key, ...invalid }])
    await client.applied()
    assert.ok(!find('button', request))
    assert.equal(await vault.testSshRequest(key.id), false)
  }
  vault.items.set(items)
  await client.applied()
  assert.equal(await vault.testSshRequest('missing'), false)
  const longName = 'Example SSH' + 'x'.repeat(65) + '😀xyz'
  vault.items.set([{ ...key, name: longName }])
  await client.applied()
  const actionName = all('button').find(node => node.props.text === 'Test SSH request').props.accessibleName
  assert.ok(actionName.isWellFormed(), 'Accessible caption splits a surrogate pair')
  vault.items.set(items)
  await client.applied()
  await click(request)
  assert.ok(focused() === find('button', 'Deny') && focused(), 'Focus the safe action on entry')
  assert.ok(seen('Test request only') && seen('Confirm SSH key usage') && seen('SSH fixture') && seen('Example SSH'))
  assert.ok(seen('Warning: Agent Forwarding') && seen('sign a git commit'))
  assert.ok(!find('button', 'New item') && !all('entry').length && !all('textview').length)
  const first = vault.sshPrompt()
  assert.deepEqual(Object.keys(first).sort(), ['applicationName', 'cipherName', 'isAgentForwarding', 'namespace', 'respond'])
  // A form default or a programmatic submit can carry the real submitter
  // without a user activation. Both must leave the decision pending.
  const tree = node => [node, ...node.children.flatMap(tree)]
  const form = tree(client.renderer.host).find(node => node.name === 'form' &&
    node.getAttribute('data-testid') === 'ssh-approval-dialog')
  const submit = tree(form).find(node => node.name === 'button' && node.getAttribute('type') === 'submit')
  assert.ok(submit)
  form.requestSubmit()
  form.requestSubmit(submit)
  await client.applied()
  assert.ok(vault.sshPrompt() === first && !seen(allowed))
  const approve = find('button', 'Authorize')
  const stale = approve.events.get('activate')
  assert.equal(await vault.testSshRequest(key.id), false)
  await click('Deny')
  assert.ok(seen(denied) && !vault.sshPrompt() && approve.disposed && !approve.events.size)
  const action = vault.testSshRequest(key.id, 'example', false)
  await client.applied()
  assert.ok(seen('sign a message') && !seen('Warning: Agent Forwarding'))
  first.respond(true)
  stale({})
  await client.applied()
  assert.ok(vault.sshPrompt() && !seen(allowed))
  await click('Authorize')
  assert.equal(await action, true)
  assert.ok(seen(allowed) && !vault.sshPrompt())
  const login = vault.testSshRequest(key.id, '', false)
  await client.applied()
  assert.ok(seen(vault.language.t('unknownApplication')) && seen('authenticate to a server'))
  assert.ok(focused() === find('button', 'Deny'))
  await dispatch('button', focused().props.accessibleName, 'keydown', { keyval: 0xff1b })
  assert.equal(await login, false)
  assert.ok(seen(denied))
  const replaced = vault.testSshRequest(key.id)
  await client.applied()
  vault.items.set(items.map(item => item === key ? { ...item } : item))
  await click('Authorize')
  assert.equal(await replaced, false)
  assert.ok(seen(denied))
  vault.language.choice.set('ru')
  await client.applied()
  const russian = vault.testSshRequest(key.id)
  await client.applied()
  assert.ok(seen('Подтвердить использование ключа SSH') && seen('подписать git коммит'))
  await click('Запретить')
  assert.equal(await russian, false)
  vault.language.choice.set('en')
  await client.applied()
  const ended = vault.testSshRequest(key.id)
  await client.applied()
  const prompt = vault.sshPrompt()
  await click('End session')
  prompt.respond(true)
  assert.equal(await ended, false)
  assert.ok(!vault.sshPrompt() && !vault.items().length && !seen(allowed))
  await click('Start sample session')
  assert.equal(await vault.testSshRequest(key.id), false)
  vault.items.set([key])
  await client.applied()
  const interrupted = vault.testSshRequest(key.id)
  await client.applied()
  const onClose = vault.sshPrompt()
  close()
  onClose.respond(true)
  assert.equal(await interrupted, false)
  assert.ok(client.app.destroyed && !vault.sshPrompt() && !vault.items().length)
  assert.equal(closed, 1)
  assert.equal(clipboard.length, 0)
  for (const name of ['document', 'window', 'process', 'fetch', 'WebAssembly']) assert.equal(context[name], undefined)
} finally {
  if (!client.app.destroyed) close()
}
console.log('PASS SDK key generation and one-shot SSH decisions, forwarding, stale requests, Escape, session end and close')
