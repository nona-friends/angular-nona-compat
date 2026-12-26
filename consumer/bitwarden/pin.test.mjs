import assert from 'node:assert/strict'
import { exerciseProfileLanguage } from './language.test.mjs'

export async function exercisePin(ui, alias, secret, itemName) {
  const vault = ui.client.instance
  const pin = 'ONLY_SYNTHETIC_PIN_1'
  const replacement = 'ONLY_SYNTHETIC_PIN_2'
  let file = vault.storage.read(alias)
  const unchanged = () => assert.ok(vault.storage.read(alias) === file,
    'The PIN operation must leave the sealed local profile unchanged')
  const locked = n => {
    assert.ok(!vault.profile && !vault.items().length && !vault.visible().length)
    assert.ok(!ui.find('entry', 'Search vault') && !ui.find('password', 'Test password'))
    assert.ok(ui.find('password', 'Test PIN')?.props.text === '')
    assert.equal(vault.pinRemaining(), n)
    assert.equal(ui.find('button', 'Unlock with PIN')?.props.enabled, false)
    unchanged()
  }
  const configure = async (label, code) => {
    await ui.click('Settings')
    await ui.enter('Search settings', 'pin', 'entry')
    await ui.click(label)
    await ui.verify(secret)
    for (const invalid of ['   ', '    ', '12a', '🔒🔒']) {
      await ui.enter('New test PIN', invalid)
      assert.equal(ui.find('button', 'Set PIN')?.props.enabled, false)
    }
    await ui.enter('New test PIN', code)
    await ui.click('Set PIN')
    assert.ok(ui.find('button', 'Lock vault'))
    unchanged()
  }
  const attempt = async value => {
    await ui.enter('Test PIN', value)
    await ui.click('Unlock with PIN')
  }
  await exerciseProfileLanguage(ui, alias, secret)
  await ui.click('Settings')
  assert.ok(ui.find('button', 'Configure PIN') && !ui.find('entry', 'Items per page'))
  await ui.click('All settings')
  await ui.enter('Items per page', '2', 'entry')
  assert.equal(ui.find('button', 'Configure PIN')?.props.enabled, false)
  await ui.click('Cancel')
  await ui.click('Settings')
  await ui.click('Configure PIN')
  await ui.verify('not-the-test-profile-password')
  assert.ok(!ui.find('password', 'New test PIN'))
  await ui.verify(secret)
  await ui.enter('New test PIN', pin)
  await ui.click('Cancel')
  assert.equal(vault.pinRemaining(), 0)
  await configure('Configure PIN', pin)
  // Writing after enrollment must not introduce any PIN state in the file.
  await ui.click('New item')
  await ui.click('Secure note')
  await ui.enter('Name', 'After enrollment', 'entry')
  await ui.click('Save')
  const saved = vault.storage.read(alias)
  assert.ok(saved !== file && !saved.includes(pin) && !saved.includes('After enrollment'))
  assert.deepEqual(Object.keys(JSON.parse(saved)).sort(), Object.keys(JSON.parse(file)).sort())
  file = saved
  const old = vault.profile
  await ui.click('Lock vault')
  locked(5)
  const read = vault.storage.read.bind(vault.storage)
  vault.storage.read = () => { throw Error('Synthetic read failure') }
  try { await ui.enter('Test PIN', pin) }
  finally { vault.storage.read = read }
  locked(5)
  assert.ok(vault.alert().includes('local data'))
  await ui.enter('Test PIN', replacement)
  locked(4)
  await ui.enter('Test PIN', 'unfinished')
  await ui.click('Use password')
  ui.locked()
  await ui.enter('Test password', 'unfinished')
  await ui.click('Use PIN')
  locked(4)
  await ui.enter('Test PIN', 'not-complete')
  await ui.dispatch('password', 'Test PIN', 'activate', {})
  locked(3)
  await ui.enter('Test PIN', pin)
  assert.ok(old.disposed && vault.profile && old !== vault.profile)
  assert.ok(vault.items().some(row => row.name === itemName))
  assert.ok(vault.items().some(row => row.name === 'After enrollment'))
  assert.equal(vault.pinRemaining(), 5)
  unchanged()
  console.log('PASS SDK PIN enrollment, password gate, Enter, field clearing and auto-submit on a fresh client')

  await configure('Change PIN', replacement)
  await ui.click('Lock vault')
  locked(5)
  await ui.enter('Test PIN', pin)
  locked(4)
  await ui.enter('Test PIN', replacement)
  assert.ok(vault.items().some(row => row.name === itemName))
  await ui.click('Settings')
  await ui.click('Disable PIN')
  await ui.verify(secret)
  await ui.click('Lock vault')
  ui.locked()
  assert.ok(!ui.find('button', 'Use PIN'))
  await ui.unlock(secret)
  unchanged()
  console.log('PASS PIN replacement, rejection of the old PIN and password-only unlock after disable')

  await configure('Configure PIN', '🔒abc')
  await ui.click('Lock vault')
  await ui.enter('Test PIN', '🔒abc')
  assert.ok(vault.items().some(row => row.name === itemName))
  await ui.click('Lock vault')
  vault.storage.read = () => JSON.stringify({...JSON.parse(file), id: '00000000-0000-4000-8000-000000000001'})
  try { await ui.enter('Test PIN', '🔒abc') }
  finally { vault.storage.read = read }
  ui.locked()
  assert.ok(!vault.pins.has(alias) && !ui.find('button', 'Use PIN'))
  await ui.unlock(secret)
  unchanged()
  console.log('PASS saved item after enrollment, separate storage failures, Unicode PIN and stale profile binding')

  await configure('Configure PIN', pin)
  await ui.click('Lock vault')
  for (let remaining = 4; remaining >= 0; remaining--) {
    await attempt('incorrect-test-pin')
    if (remaining) locked(remaining)
  }
  assert.ok(!vault.profile && !vault.items().length && vault.screen() === 'start')
  assert.ok(!vault.recent().includes(alias) && !vault.pins.has(alias))
  await ui.click(alias)
  ui.locked()
  assert.ok(!ui.find('button', 'Use PIN'))
  await ui.unlock(secret)
  assert.ok(vault.items().some(row => row.name === itemName))
  unchanged()
  console.log('PASS fifth rejected PIN removes only the session, password reopens the unchanged profile')
}
