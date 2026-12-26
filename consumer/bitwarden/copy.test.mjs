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
  await click('General')
  await change(false)
  await click('Save settings')

  // Synthetic records let us cover all field menus independently of the
  // editors. Each field is selected via the rendered Angular control.
  const model = vault.items().find(item => item.name === 'Mail')
  // Six fixed-width actions would overflow the list beside the sidebar.
  // Keep the metadata and Copy on their own lines above and below the actions.
  vault.items.set([model])
  vault.server.set('login')
  vault.collections.set([{id:'group', organizationId:'team', name:'Test'}])
  await client.applied()
  const shareRow = find('button', 'Share item').parent
  const siblings = shareRow.parent.children
  const rowIndex = siblings.indexOf(shareRow)
  const details = siblings[rowIndex - 1]
  assert.ok(details.kind === 'text' && details.props.width === 'fill' && details.props.text.startsWith('Login'))
  assert.equal(find('button', 'Copy from Mail').parent, siblings[rowIndex + 1])
  assert.equal(shareRow.children.filter(child => child.kind === 'button').length, 5)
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

export async function exerciseCopyShortcuts({client, all, find, click, input, control, clipboard}) {
  const initial = clipboard.length
  await click('End session')
  await click('Start sample session')
  const bindings = find('entry', 'Search vault').owner.shortcuts
  const bound = key => bindings.get(key.charCodeAt(0) + '/4')
  const unbound = () => assert.ok(!bound('u') && !bound('p') && !bound('t'))
  unbound()
  await control('n')
  await input('Username', 'draft@example.invalid')
  unbound()
  await click('Cancel')
  await click('Mail')
  assert.ok(bound('p') && bound('u') && !bound('t'))
  const stale = bound('p')
  await input('Username', 'draft@example.invalid')
  await input('Password', 'unsaved fixture', 'password')
  await control('p')
  assert.ok(find('button', 'Copy password') && !all('password').length)
  unbound()
  assert.equal(clipboard.length, initial)
  await click('Cancel')
  assert.ok(find('entry', 'Username').props.text === 'draft@example.invalid')
  assert.ok(find('password', 'Password').props.text === 'unsaved fixture')
  await control('p')
  await click('Copy password')
  assert.ok(clipboard.length === initial + 1 && clipboard.at(-1) === 'Synthetic only')
  assert.ok(find('password', 'Password').props.text === 'unsaved fixture')
  await control('u')
  assert.ok(clipboard.length === initial + 2 && clipboard.at(-1) === 'alex@example.invalid')
  await click('Generate password')
  unbound()
  await click('Use password')
  assert.ok(bound('p'))
  const retired = new WeakRef(client.instance.editor())
  await click('Cancel')
  unbound()
  // Node-only check. Reading the view query here would itself release a
  // stale cached editor and mask the regression. Never print the object.
  if (globalThis.gc) {
    let released = false
    for (let turn = 0; turn < 5 && !released; turn++) {
      await new Promise(setImmediate)
      globalThis.gc()
      released = retired.deref() === undefined
    }
    assert.ok(released, 'Closed editor is still reachable')
    console.log('PASS closed login editor and unsaved draft released on cancellation')
  }
  await click('Project board')
  assert.ok(bound('u') && !bound('p') && !bound('t'))
  stale()
  await client.applied()
  assert.equal(clipboard.length, initial + 2)
  await click('Cancel')
  unbound()
  console.log('PASS scoped login shortcuts use saved fields, preserve drafts and release on generator, navigation and consent')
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
  await click('Private fixture')
  assert.ok(!find('password', 'Test password').owner.shortcuts.has('112/4'))
  await verify(password)
  ui.shortcut(112, 4)
  await ui.client.applied()
  assert.equal(clipboard.length, initial + 2)
  await click('Copy password')
  assert.ok(clipboard.length === initial + 3 && clipboard.at(-1) === 'synthetic_csv_cell')
  assert.ok(find('password', 'Password') && !find('button', 'Verify password'))
  await click('Cancel')
  console.log('PASS pinned per-field reprompt, rejection, cancellation, successful copy and lock')
}

export async function exerciseTeamCode({vault, client, click, enter, find, item, clipboard,
  shortcut, locked, nextSnapshot}) {
  const name = 'Test team login'
  const key = 'JBSWY3DPEHPK3PXP' // Public test input only
  const commands = find('button', 'Sync now').owner.shortcuts
  const combination = '116/4'
  await click('Shared folders')
  await click('Create test team')
  await enter('Shared folder name', 'Test codes')
  await click('Add shared folder')
  await click('Folder · Test codes')
  await click('New item')
  await click('Login')
  await enter('Name', name)
  await enter('Authenticator key', key, 'password')
  await click('Save')
  const team = vault.teams()[0].id
  assert.ok(item(name)?.organizationId === team)
  assert.equal(find('button', 'Copy from ' + name).props.enabled, false)
  await click(name)
  assert.ok(!commands.has(combination))
  await click('Cancel')
  // One isolated fixture snapshot offers team verification codes. Keep
  // normal server data unchanged so the subsequent sync revokes access.
  nextSnapshot(data => {
    const row = data.ciphers.find(row => row.id === item(name).id)
    assert.ok(row && row.organizationId === team && row.organizationUseTotp === false)
    row.organizationUseTotp = true
  })
  await click('Sync now')
  assert.equal(vault.alert(), 'Sync complete')
  const action = 'Copy verification code from ' + name
  await click(action)
  assert.equal(clipboard.length, 0)
  await click('Copy verification code')
  assert.ok(clipboard.length === 1 && /^\d{6}$/.test(clipboard[0]))
  await click(name)
  const stale = commands.get(combination)
  assert.equal(typeof stale, 'function')
  await enter('Authenticator key', '', 'password')
  shortcut(116, 4)
  await client.applied()
  assert.ok(clipboard.length === 2 && /^\d{6}$/.test(clipboard[1]))
  assert.ok(find('password', 'Authenticator key').props.text === '')
  await click('Cancel')
  await click('Sync now')
  assert.ok(!find('button', action))
  await click(name)
  assert.ok(!commands.has(combination))
  stale()
  await client.applied()
  await click('Lock vault')
  locked()
  assert.equal(clipboard.length, 2)
  console.log('PASS SDK code copy with a synthetic team grant, Ctrl+T, draft isolation and revocation')
}
