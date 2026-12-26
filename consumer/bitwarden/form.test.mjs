import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { createTestGui } from '../../test-gui.mjs'

const bundle = await readFile(new URL('../../out/bitwarden-form/form.js', import.meta.url), 'utf8')
const { gui, all, close, clipboard } = createTestGui()
const lifecycle = []
const invalid = ['14725', '12345x', '１２３４５６']
const replacement = '147258'
const secondFactor = '246810'
const sample = 'fixtureOnly783'
const updated = 'updatedFixture456'
const codes = [...invalid, replacement, secondFactor, sample, updated, '😀'.repeat(11), 'x'.repeat(1024)]

// Inspect creation and every update, including controls removed in the same frame.
function checkExposure(kind, props) {
  assert.ok(kind !== 'entry' && kind !== 'textview', 'Unexpected unmasked input')
  for (const code of codes) {
    assert.ok(!props.accessibleName?.includes(code), 'Fixture input in an accessible name')
    assert.ok(kind === 'password' || !props.text?.includes(code), 'Fixture input in visible text')
  }
}
class FormElement extends gui.Element {
  constructor(kind, props, children) {
    checkExposure(kind, props)
    super(kind, props, children)
  }
  update(props) {
    checkExposure(this.kind, props)
    super.update(props)
  }
}

const unexpected = () => { throw Error('Unexpected form diagnostic') }
const context = {
  performance, queueMicrotask, setTimeout, clearTimeout, TextEncoder, TextDecoder, WebAssembly: undefined,
  process: { getBuiltinModule(name) {
    assert.ok(name === 'nona:gui', 'Unexpected builtin')
    return { ...gui, Element: FormElement }
  } },
  console: {
    log(...args) {
      assert.ok(args.length === 1 && (args[0] === 'ready' || args[0] === 'closed'), 'Unexpected form output')
      lifecycle.push(args[0])
    },
    error: unexpected, warn: unexpected, info: unexpected, debug: unexpected,
  },
}
function checkGlobals() {
  for (const name of ['window', 'document', 'Element', 'HTMLElement', 'Node', 'Event', 'ClipboardEvent',
    'navigator', 'fetch', 'Headers', 'Request', 'Response', 'WebAssembly']) {
    assert.ok(context[name] === undefined, 'Unexpected browser, network or Wasm global')
  }
}
runInNewContext(bundle, context)
const app = await context.formReady
assert.ok(app)
const find = (kind, name) => {
  const matches = all(kind).filter(widget => widget.props.accessibleName === name)
  assert.equal(matches.length, 1, 'Expected one ' + name)
  return matches[0]
}
const button = name => find('button', name)
const field = name => {
  assert.equal(all('password').length, 1)
  return find('password', name)
}
const hasText = text => all('text').some(widget => widget.props.text === text)
async function dispatch(widget, event, payload = {}) {
  assert.ok(!widget.disposed && widget.props.enabled !== false, 'Inactive form control')
  widget.events.get(event)(payload)
  await app.applied()
  checkGlobals()
}
try {
  await app.applied()
  checkGlobals()
  assert.deepEqual(lifecycle, ['ready'])
  assert.equal(find('text', 'Verify your identity').props.role, 'heading')
  const device = field('Verification code')
  const proceed = 'Continue logging in'
  assert.equal(button(proceed).props.enabled, false)
  for (const text of invalid) {
    await dispatch(device, 'input', {text})
    assert.equal(button(proceed).props.enabled, false)
  }
  await dispatch(device, 'activate')
  assert.ok(field('Verification code') === device && !!device.props.text)
  await dispatch(button('Resend code'), 'activate')
  assert.ok(hasText('Replacement ready'))
  assert.ok(field('Verification code').props.text === '', 'Code was retained after resend')
  assert.equal(button('Resend code').props.enabled, false)
  assert.equal(button(proceed).props.enabled, false)
  await dispatch(field('Verification code'), 'input', {text: replacement})
  assert.equal(button(proceed).props.enabled, true)
  await dispatch(field('Verification code'), 'activate')
  assert.ok(device.disposed && !device.events.size && !device.props.text)

  const authenticator = field('Authenticator code')
  assert.ok(!authenticator.props.text)
  assert.equal(button('Continue sign in').props.enabled, false)
  await dispatch(authenticator, 'input', {text: secondFactor})
  await dispatch(button('Continue sign in'), 'activate')
  assert.ok(authenticator.disposed && !authenticator.events.size && !authenticator.props.text)
  assert.equal(find('text', 'Export').props.role, 'heading')
  const draft = find('password', 'File password')
  await dispatch(draft, 'input', {text: sample})
  await dispatch(button('Cancel'), 'activate')
  assert.ok(draft.disposed && !draft.events.size && !draft.props.text)
  await dispatch(button('Reopen export'), 'activate')
  const file = find('password', 'File password')
  const confirmation = find('password', 'Confirm file password')
  assert.ok(!file.props.text && !confirmation.props.text)
  for (const text of ['😀'.repeat(11), 'x'.repeat(1024), 'x'.repeat(1025)]) {
    await dispatch(file, 'input', {text})
    await dispatch(confirmation, 'input', {text})
    assert.equal(button('Export').props.enabled, false)
    await dispatch(confirmation, 'activate')
    assert.ok(!file.disposed)
  }
  for (const text of ['😀'.repeat(12), 'x'.repeat(1023), sample]) {
    await dispatch(file, 'input', {text})
    assert.equal(button('Export').props.enabled, false)
    await dispatch(confirmation, 'input', {text})
    assert.equal(button('Export').props.enabled, true)
  }
  await dispatch(confirmation, 'activate')
  assert.ok([file, confirmation].every(control => control.disposed && !control.events.size && !control.props.text))
  assert.equal(find('text', 'Change master password').props.role, 'heading')
  const current = find('password', 'Current master password')
  const next = find('password', 'New master password')
  const repeat = find('password', 'Confirm new master password')
  const canChange = () => button('Save master password').props.enabled
  assert.ok(!canChange() && !current.props.text && !next.props.text && !repeat.props.text)
  await dispatch(current, 'input', {text: sample})
  for (const text of [sample, '😀'.repeat(11), 'x'.repeat(1024)]) {
    await dispatch(next, 'input', {text})
    await dispatch(repeat, 'input', {text})
    assert.equal(canChange(), false)
    await dispatch(repeat, 'activate')
    assert.ok(!current.disposed)
  }
  await dispatch(next, 'input', {text: updated})
  assert.equal(canChange(), false)
  await dispatch(repeat, 'input', {text: updated})
  assert.equal(canChange(), true)
  await dispatch(repeat, 'activate')
  assert.ok([current, next, repeat].every(control => control.disposed && !control.events.size && !control.props.text))
  assert.ok(hasText('All four forms submitted'))
  assert.equal(all('password').length, 0)
  assert.deepEqual(lifecycle, ['ready'])
} finally {
  close()
}
assert.ok(app.app.destroyed && !app.renderer.host.children.length)
assert.deepEqual(lifecycle, ['ready', 'closed'])
assert.equal(clipboard.length, 0)
checkGlobals()
console.log('PASS isolated AOT forms, protected input, resend, Authenticator, export footer, password dialog, Enter and teardown')
