import assert from 'node:assert/strict'

// Only the current, explicit confirmation may approve the in-process request.
export async function exerciseConnection({client, all, click, find, focused, dispatch, clipboard}) {
  const vault = client.instance
  const text = value => all('text').some(widget => widget.props.text.includes(value))
  const title = expected => {
    const matches = all('text').filter(widget => widget.props.role === 'heading' &&
      widget.props.text === expected && widget.props.accessibleName === expected)
    assert.equal(matches.length, 1, 'Expected one exact native connection heading')
  }
  const count = clipboard.length
  await click('Test connection')
  title('Nona fixture wants to connect to Bitwarden:')
  assert.ok(text('Would you like to approve this request?') && text('do not approve it.'))
  assert.ok(focused() === find('button', 'No'))
  assert.ok(!all('entry').length && !all('password').length)
  const first = vault.connectionPrompt()
  const stale = find('button', 'Yes').events.get('activate')
  assert.equal(await vault.testConnection(), false)
  await dispatch(focused(), 'keydown', { keyval: 0xff1b })
  assert.equal(await first.request.result, false)
  assert.ok(text('Test connection denied.'))

  const next = vault.testConnection()
  await client.applied()
  const current = vault.connectionPrompt()
  first.respond(true)
  stale({})
  await client.applied()
  assert.ok(vault.connectionPrompt() === current)
  await click('No')
  assert.equal(await next, false)
  const approved = vault.testConnection()
  await client.applied()
  await click('Yes')
  assert.equal(await approved, true)
  assert.ok(text('Test connection approved once.') && !vault.connectionPrompt())

  vault.language.choice.set('ru')
  await client.applied()
  await click('Тест соединения')
  const again = vault.connectionPrompt()
  title('Nona fixture хочет подключиться к Bitwarden:')
  assert.ok(focused() === find('button', 'Нет'))
  await click('Нет')
  assert.equal(await again.request.result, false)
  vault.language.choice.set('en')
  await client.applied()
  const pending = vault.testConnection()
  await client.applied()
  const previous = vault.connectionPrompt()
  await click('End session')
  assert.equal(await pending, false)
  previous.respond(true)
  assert.ok(!vault.connectionPrompt() && !vault.items().length)
  assert.equal(clipboard.length, count)
  await click('Start sample session')
  console.log('PASS Desktop connection dialog, translations, safe focus, Escape, stale responses and session end')
}
