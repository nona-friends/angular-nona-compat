import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'

// Start on the list of a freshly created, unlocked synthetic local profile.
export async function exercisePasswordChange(ui, alias, secret, launch) {
  const vault = ui.client.instance
  const storage = vault.storage
  const replacement = 'ONLY_SYNTHETIC_новый_🔑_42'
  const wrong = 'ONLY_SYNTHETIC_incorrect_42'
  const pin = 'ONLY_SYNTHETIC_PIN_42'
  const note = 'Synthetic re-open check'
  const action = 'Change master password'
  const save = 'Save master password'
  const current = 'Current master password'
  const next = 'New master password'
  const confirm = 'Confirm new master password'
  const labels = [current, next, confirm]
  const button = name => ui.find('button', name)
  const sealed = () => storage.read(alias)
  const safe = text => [secret, replacement, wrong, pin].every(value => !text.includes(value))
  function privateFields(app = ui) {
    assert.ok(!app.clipboard.length && safe(app.client.instance.alert()), 'Unexpected disclosure or clipboard write')
    for (const kind of ['entry', 'text', 'textview', 'button', 'toggle']) {
      assert.ok(app.all(kind).every(node => safe(JSON.stringify(node.props))), 'Exposed an input outside a password field')
    }
  }
  function cleared() {
    assert.ok(labels.every(name => ui.find('password', name)?.props.text === '') &&
      button(save)?.props.enabled === false, 'Expected three empty password inputs and a disabled submitter')
    privateFields()
  }
  async function open() {
    await ui.click('Settings')
    assert.ok(button('Security')?.props.enabled === false && button(action), 'Missing local Security action')
    await ui.click(action)
    cleared()
  }
  async function fill(oldValue = secret, value = replacement, repeat = value) {
    await ui.enter(current, oldValue)
    await ui.enter(next, value)
    await ui.enter(confirm, repeat)
    privateFields()
  }
  async function rejected(expected) {
    await ui.click(save)
    cleared()
    assert.ok(vault.profile && vault.alert() && sealed() === expected, 'A refused change modified the profile')
  }
  async function cancel() {
    await ui.click('Cancel')
    assert.ok(button(action) && !ui.all('password').length)
    await ui.click('Cancel')
    assert.ok(button('New item'))
  }

  await ui.click('New item')
  await ui.click('Secure note')
  await ui.enter('Name', note, 'entry')
  await ui.click('Save')
  const original = sealed()
  assert.ok(original && vault.items().some(row => row.name === note))
  await ui.click('Settings')
  await ui.enter('Inactivity timeout (minutes)', '20', 'entry')
  await ui.enter('Search settings', 'master password', 'entry')
  assert.equal(ui.all('button').filter(node => node.props.accessibleName === action).length, 1)
  assert.equal(button(action).props.enabled, false)
  await ui.click('Open password settings')
  assert.equal(button(action).props.enabled, false)
  await ui.click('Cancel')
  await open()
  for (const args of [[''], [secret, 'short'], [secret, secret], [secret, replacement, wrong],
    [secret, 'x'.repeat(1024)]]) {
    await fill(...args)
    assert.ok(button(save).props.enabled === false, 'Enabled an invalid password change')
  }
  await fill()
  const retired = button(save).events.get('activate')
  await cancel()
  retired({})
  await vault.settled()
  await ui.client.applied()
  assert.ok(sealed() === original && button('New item'), 'Cancelled form still submitted')
  await open()
  await fill(wrong)
  await rejected(original)
  console.log('PASS local password validation, cancellation, retired submitter and rejected current password')

  // Inject an I/O refusal and then a cooperating writer winning the race
  // after authentication. Both paths must leave a usable profile on disk.
  const write = storage.write
  const competing = original + '\n' // Different serialized version, same valid sealed contents.
  let attempts = 0, expectedVersion = true
  try {
    storage.write = (name, expected, candidate) => {
      attempts++
      expectedVersion &&= name === alias && expected === original && candidate !== original && safe(candidate)
      if (attempts === 1) throw Error('Synthetic write refusal')
      if (attempts === 2) write.call(storage, alias, original, competing)
      return write.call(storage, name, expected, candidate)
    }
    await fill()
    await rejected(original)
    assert.ok(attempts === 1 && expectedVersion, 'Unexpected write attempt or retry')
    await fill()
    await rejected(competing)
    assert.ok(attempts === 2 && expectedVersion, 'Lost the expected-version guard')
  } finally {
    storage.write = write
  }
  await cancel()
  await ui.click('Lock vault')
  ui.locked()
  await ui.unlock(secret)
  assert.ok(button('New item') && sealed() === competing, 'Prior password did not reopen the winning version')
  console.log('PASS refused write and conflicting profile version preserve the earlier password')

  await ui.click('Settings')
  await ui.click('Configure PIN')
  await ui.verify(secret)
  await ui.enter('New test PIN', pin)
  await ui.click('Set PIN')
  assert.ok(vault.pins.has(alias) && vault.pinRemaining() === 5)
  const profile = vault.profile
  const before = JSON.parse(sealed())
  await open()
  await fill()
  await ui.click(save)
  ui.locked()
  privateFields()
  assert.ok(profile.disposed && !vault.profile && !vault.pins.has(alias) && vault.pinRemaining() === 0 &&
    !button('Use PIN') && !ui.find('password', 'Test PIN') && labels.every(name => !ui.find('password', name)))
  const changed = sealed()
  assert.ok(changed && safe(changed) && !changed.includes(note), 'Unexpected plaintext in the stored profile')
  const after = JSON.parse(changed)
  assert.ok(typeof after.wrappedUserKey === 'string' && !!after.wrappedUserKey &&
    after.wrappedUserKey !== before.wrappedUserKey &&
    isDeepStrictEqual({ ...after, wrappedUserKey: before.wrappedUserKey }, before),
  'Changing the password must only replace the wrapped user key')

  await ui.unlock(secret)
  ui.locked()
  assert.ok(vault.alert() && sealed() === changed, 'Old password still accepted or changed storage')
  await ui.unlock(replacement)
  const reopened = app => {
    const instance = app.client.instance
    assert.ok(instance.profile && instance.alias() === alias && instance.storage.read(alias) === changed &&
      instance.items().some(row => row.name === note) && !instance.pins.has(alias), 'Failed to reopen the same profile')
    privateFields(app)
  }
  reopened(ui)
  if (storage.persistent) {
    const independent = await launch()
    try {
      await independent.click(alias)
      await independent.unlock(replacement)
      reopened(independent)
    } finally {
      independent.close()
    }
    console.log('PASS changed password reopens the private Linux profile in a fresh client')
  }
  console.log('PASS local password rewrap, lock, session PIN removal, old password rejection and vault recovery')
}
