import assert from 'node:assert/strict'

export async function exerciseCopy({client, all, find, click, input, dispatch, clipboard}) {
  const vault = client.instance
  const press = label => dispatch(find('button', label), 'activate', {})
  const wrote = (value, count) => {
    assert.equal(clipboard.length, count)
    assert.ok(clipboard.at(-1) === value, 'Unexpected fixture field')
  }
  assert.equal(clipboard.length, 0)
  assert.equal(find('button', 'Copy from Example card').props.enabled, false)
  await press('Copy from Mail')
  assert.ok(find('button', 'Copy password') && !all('password').length)
  assert.ok(!all('text').some(widget => widget.props.text.includes('Synthetic only')))
  const stale = find('button', 'Copy password').events.get('activate')
  await click('Cancel')
  stale({})
  await client.applied()
  assert.equal(clipboard.length, 0)
  await press('Copy from Mail')
  await click('Copy username')
  wrote('alex@example.invalid', 1)
  await press('Copy username from Project board')
  wrote('dev@example.invalid', 2)

  const option = 'Show quick copy actions in vault'
  const change = checked => dispatch(find('toggle', option), 'change', {checked})
  await click('Settings')
  await input('Search settings', 'quick copy')
  await click('Open quick copy')
  assert.equal(find('toggle', option).props.checked, false)
  await change(true)
  await click('Cancel')
  assert.ok(find('button', 'Copy from Mail'))
  await click('Settings')
  await click('General')
  await change(true)
  await click('Save settings')
  assert.ok(vault.quickCopy())
  assert.equal(find('button', 'Copy password from Project board').props.enabled, false)
  assert.equal(find('button', 'Copy verification code from Mail').props.enabled, false)
  await press('Copy password from Mail')
  wrote('Synthetic only', 3)
  assert.ok(!vault.alert().includes('Synthetic only'))
  await click('End session')
  await click('Start sample session')
  assert.ok(vault.quickCopy())
  await press('Copy username from Mail')
  assert.equal(vault.screen(), 'copy')
  assert.equal(clipboard.length, 3)
  await click('Cancel')
  await click('Settings')
  await change(false)
  await click('Save settings')

  // Synthetic records let us cover all field menus independently of the
  // editors. Each field is selected via the rendered Angular control.
  const model = vault.items().find(item => item.name === 'Mail')
  // With sharing enabled, six fixed-width buttons cannot fit next to the
  // metadata at the default content width. Keep Copy in its own row.
  vault.items.set([model])
  vault.server.set('login')
  vault.collections.set([{id:'group', organizationId:'team', name:'Test'}])
  await client.applied()
  const shareRow = find('button', 'Share item').parent
  assert.ok(!shareRow.children.includes(find('button', 'Copy from Mail')))
  assert.ok(shareRow.children.some(child => child.kind === 'text'))
  assert.ok(shareRow.children.reduce((width, child) =>
    width + (typeof child.props.width === 'number' ? child.props.width : 0), 0)
    + (shareRow.children.length - 1) * shareRow.props.gap <= 840)
  vault.server.set(null)
  vault.collections.set([])
  const address = { address1:'Synthetic', address2:'A', city:'Town', state:'State', postalCode:'123', country:'ZZ' }
  const rows = [
    [1, {username:'actor', password:'synthetic', totp:'never copy this key'}, 'Copy username', 'actor'],
    [2, {}, 'Copy note', 'Тест\nSecond line'],
    [3, {number:'0000', code:'xyz'}, 'Copy security code', 'xyz'],
    [4, {...address, phone:'test'}, 'Copy address', 'Synthetic, A\nTown, State, 123\nZZ'],
    [5, {keyFingerprint:'sample-fingerprint'}, 'Copy fingerprint', 'sample-fingerprint'],
    [6, {nameOnAccount:'Test', branchNumber:'0'}, 'Copy branch number', '0'],
    [7, {firstName:'Test', licenseNumber:'fixture'}, 'Copy license number', 'fixture'],
    [8, {givenName:'Test', passportNumber:'sample'}, 'Copy passport number', 'sample'],
  ]
  let total = clipboard.length
  for (const [type, fields, label, value] of rows) {
    const row = {...model, id:'copy-' + type, type, name:'Fixture', notes:'Тест\nSecond line', fields}
    vault.items.set([row])
    await client.applied()
    await press((type === 2 ? label : 'Copy') + ' from Fixture')
    if (type !== 2 || vault.screen() === 'copy') {
      if (type === 1) assert.ok(!all('button').some(widget => widget.props.text === 'Copy verification code'))
      await click(label)
    }
    wrote(value, ++total)
  }
  const last = vault.items()[0]
  vault.items.set([{...last, deleted:true}])
  await client.applied()
  vault.beginCopy(last, 'passportNumber')
  await click('Trash')
  assert.ok(!all('button').some(widget => widget.props.text.startsWith('Copy')))
  assert.equal(clipboard.length, total)
  console.log('PASS copy options across eight types, session consent, saved quick actions, stale controls and no seed disclosure')
}

export async function exerciseProtectedCopy(ui, password) {
  const {clipboard, click, verify, find} = ui
  const invoke = async label => {
    await click('Copy from Private fixture')
    await click(label)
  }
  const initial = clipboard.length
  await invoke('Copy password')
  assert.ok(find('button', 'Verify password'))
  await verify('wrong synthetic value')
  assert.equal(clipboard.length, initial)
  await click('Cancel')
  await invoke('Copy username')
  assert.ok(clipboard.length === initial + 1 && clipboard.at(-1) === 'hiddenuser')
  await invoke('Copy password')
  await verify(password)
  assert.ok(clipboard.length === initial + 2 && clipboard.at(-1) === 'synthetic_csv_cell')
  await invoke('Copy password')
  await click('Lock vault')
  ui.locked()
  assert.ok(!ui.client.instance.copyRequest() && !ui.client.instance.copyMenu())
  await ui.unlock(password)
  assert.equal(clipboard.length, initial + 2)
  await ui.enter('Search vault', 'Private fixture', 'entry')
  console.log('PASS pinned per-field reprompt, rejection, cancellation, successful copy and lock')
}
