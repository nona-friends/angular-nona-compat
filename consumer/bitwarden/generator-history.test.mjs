import assert from 'node:assert/strict'

// Exercise the same compiled model as the Desktop client without writing 200 files.
export async function exerciseSessionHistory({client, click, find, hasText, context}) {
  const local = new context.HistorySession()
  for (let i = 0; i < 201; i++) local.track('test-' + i, 'password')
  local.track('test-199', 'password')
  assert.equal(local.list().length, 200)
  assert.ok(local.list()[0].credential === 'test-200' && local.list()[199].credential === 'test-1')
  const record = local.list()[0].toJSON()
  const recovered = context.restoreHistory([record])[0]
  assert.ok(recovered.generationDate.valueOf() === record.generationDate)
  assert.equal(context.restoreHistory(undefined).length, 0)
  for (const bad of [
    null, [record, record], Array(201).fill(record), [{...record, category: 'email'}],
    [{...record, category: ['password']}], [{...record, generationDate: -1}],
    [{...record, credential: '\0'}], [{...record, algorithm: 'unknown'}],
  ]) assert.throws(() => context.restoreHistory(bad), /history is unavailable/)
  local.close()
  local.track('late', 'username')
  assert.equal(local.list().length, 0)

  await click('Generator')
  const first = find('password', 'Generated password').props.text
  await click('Username')
  await click('Plus addressed email')
  await click('Catch-all email')
  await click('Generator history')
  assert.ok(hasText('Generated values · 4'))
  assert.ok(find('password', 'History email 1') && find('password', 'History email 2'))
  assert.ok(find('password', 'History username 3'))
  await click('Older')
  assert.ok(find('password', 'History password 4').props.text === first)
  await click('Newer')
  const previous = client.instance.generatorHistory.session()
  await click('End session')
  assert.equal(previous.list().length, 0)
  await click('Start sample session')
  await click('Generator')
  await click('Generator history')
  assert.ok(hasText('Generated values · 1'))
  await click('Back to generator')
  await click('Cancel')
  console.log('PASS generator history limits, validation, categories, paging and session isolation')
}

export async function exerciseGeneratorHistory(ui, alias, secret) {
  const vault = ui.client.instance
  const storage = vault.storage
  const stored = storage.read(alias)
  const firstSession = vault.generatorHistory.session()
  const generated = () => ui.find('password', 'Generated password').props.text
  const masked = name => ui.find('password', 'History ' + name)?.props.text
  const hasText = text => ui.all('text').some(node => node.props.text.trim() === text)
  await ui.click('Generator')
  const first = generated()
  assert.ok(first && storage.read(alias) !== stored && !storage.read(alias).includes(first))
  await ui.enter('Length', '0', 'entry')
  assert.equal(firstSession.list().length, 1)
  await ui.enter('Length', '20', 'entry')
  const second = generated()
  await ui.click('Passphrase')
  const phrase = ui.find('password', 'Generated passphrase').props.text
  await ui.click('Generator history')
  assert.ok(phrase && masked('passphrase 1') === phrase)
  assert.ok(second && masked('password 2') === second && masked('password 3') === first)
  assert.ok(!ui.all('text').some(node => [first, second, phrase].some(value => node.props.text.includes(value))))
  await ui.click('Reveal password 2')
  assert.ok(ui.find('entry', 'History password 2').props.text === second)
  await ui.click('Hide password 2')
  await ui.click('Copy password 2')
  await ui.click('Cancel')
  assert.equal(ui.clipboard.length, 0)
  await ui.click('Copy password 2')
  await ui.click('Copy once')
  assert.ok(ui.clipboard.length === 1 && ui.clipboard[0] === second)
  await ui.click('Clear history')
  await ui.click('Cancel')
  assert.ok(masked('password 2') === second)
  await ui.click('Back to generator')
  await ui.click('Cancel')

  // A normal vault save must preserve history and a history write must preserve the vault.
  await ui.click('New item')
  await ui.click('Secure note')
  await ui.enter('Name', 'History fixture', 'entry')
  await ui.click('Save')
  await ui.click('Generator')
  await ui.click('Generator history')
  await ui.click('Copy password 1')
  const delayed = ui.find('button', 'Copy once').events.get('activate')
  await ui.idle()
  ui.locked()
  assert.equal(firstSession.list().length, 0)
  assert.ok(!ui.find('button', 'Copy once') && !masked('password 1'))
  await ui.unlock(secret)
  const restored = vault.generatorHistory.session()
  assert.ok(restored !== firstSession && restored.list().length === 4)
  assert.ok(restored.list()[3].credential === first && ui.find('button', 'History fixture'))
  delayed({})
  await ui.client.applied()
  assert.equal(ui.clipboard.length, 1)
  firstSession.clear()
  assert.equal(restored.list().length, 4)
  await ui.click('Generator')
  await ui.click('Generator history')
  await ui.click('Older')
  assert.ok(masked('password 5') === first)
  await ui.click('Newer')

  const write = storage.write
  storage.write = () => { throw Error('Synthetic storage refusal') }
  try {
    await ui.click('Clear history')
    await ui.click('Confirm clear')
    assert.ok(hasText('Could not clear history. Reopen the profile.'))
    assert.equal(restored.list().length, 5)
  } finally { storage.write = write }
  await ui.click('Clear history')
  await ui.click('Confirm clear')
  assert.ok(hasText('No generated values'))
  await ui.click('Lock vault')
  ui.locked()
  await ui.unlock(secret)
  assert.equal(vault.generatorHistory.session().list().length, 0)
  assert.ok(ui.find('button', 'History fixture'))
  console.log('PASS encrypted generator history, hide, copy, idle lock, stale callback, write refusal and durable clear')
}
