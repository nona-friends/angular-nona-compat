import assert from 'node:assert/strict'

// Isolated V2 login, a personal note and a team with separate ordinary
// and default collections. Exercise actual Angular controls and SDK writes.
export async function exerciseMyItems({vault, all, find, click, enter, select, change, item, count,
  signIn, password, locked, setFault}) {
  const personal = 'ONLY_SYNTHETIC_p'
  const name = 'ONLY_SYNTHETIC_м'
  const imported = 'ONLY_SYNTHETIC_i'
  const mine = 'My items'
  const shared = 'Folder · Team workspace'
  const disabled = label => assert.equal(find('button', label)?.props.enabled, false, label)
  const shows = value => all('text').some(node => node.props.text.trim() === value)
  const create = async value => {
    await click('New item')
    await click('Secure note')
    await enter('Name', value)
    if (value === personal) {
      await click('Show notes')
      await enter('Notes', 'ONLY_SYNTHETIC_contents', 'textview')
      await click('Folder & notes')
      await select('Folder', 'ONLY_SYNTHETIC_dir')
    }
    await click('Save')
    assert.ok(item(value))
  }
  await click('Folders')
  await enter('Folder name', 'ONLY_SYNTHETIC_dir')
  await click('Add folder')
  await click('Back to vault')
  await create(personal)
  const original = item(personal).id
  await click('Shared folders')
  await click('Create test team')
  await enter('Shared folder name', 'ONLY_SYNTHETIC_O')
  await click('Add shared folder')
  await click('Join managed test team')
  assert.equal(vault.teams().length, 2)
  const [owner, team] = vault.teams()
  const folder = vault.collections().find(row => row.organizationId === team.id)
  const id = team.myItemsId
  assert.ok(!owner.myItemsId && id && folder && folder.id !== id)
  assert.equal(vault.collections().length, 2)
  assert.equal(count('POST /api/fixture/organizations'), 2)
  assert.ok(find('button', mine) && find('button', shared))
  for (const button of ['Join managed test team', 'Rename', 'Add shared folder', 'Remove', 'Folder · My items']) {
    assert.ok(!find('button', button))
  }
  for (const command of [{joinManaged: true}, {organizationId: team.id, name: 'Test'}, {remove: folder.id}]) {
    await assert.rejects(vault.profile.manage(command, vault.prefs()), /Cannot/)
  }
  await click(mine)
  assert.ok(shows('My items · Test team 2') && !find('dropdown', 'Shared folder'))
  assert.ok(vault.owner() === team.id && vault.myItemsId() === id && !vault.visible().length)
  await create(name)
  const only = value => assert.ok(vault.visible().length === 1 && vault.visible()[0].name === value)
  const own = value => assert.ok(item(value)?.organizationId === team.id &&
    item(value).collectionIds.length === 1 && item(value).collectionIds[0] === id)
  own(name)
  only(name)
  assert.equal(count('POST /api/ciphers/create'), 1)
  await enter('Search vault', 'ONLY_SYNTHETIC_М')
  only(name)
  await enter('Search vault', personal)
  assert.ok(!vault.results().length)
  await click('Clear search')
  await click('All vault items')
  assert.ok(!vault.myItemsId())
  disabled('New item')
  await select('Shared folder', shared)
  assert.ok(!vault.results().length)
  await click(mine)
  only(name)
  console.log('PASS SDK ownership policy and encrypted default collection, creation, search and isolation')

  await click('Assign collections')
  await change(shared, true)
  await click('Save assignments')
  assert.equal(item(name).collectionIds.length, 2)
  assert.ok(item(name).collectionIds.includes(id) && item(name).collectionIds.includes(folder.id))
  assert.equal(vault.myItemsId(), id)
  await click('Assign collections')
  await change(mine, false)
  disabled('Save assignments')
  await change('Confirm removal from My items', true)
  await change(mine, true)
  await change(mine, false)
  disabled('Save assignments')
  await change('Confirm removal from My items', true)
  await click('Save assignments')
  assert.ok(!vault.myItemsId() && vault.sharedId() === folder.id)
  only(name)
  await click('Assign collections')
  assert.ok(!find('toggle', mine))
  await click('Cancel')
  await assert.rejects(async () => vault.profile.assign(item(name), {
    organizationId: team.id, collectionIds: [id],
  }, vault.prefs()), /Cannot reassign/)
  assert.equal(count('PUT /api/ciphers/:id/shared-folders_v2'), 2)
  await click(mine)
  assert.ok(!vault.results().length)
  console.log('PASS shared plus default membership, removal consent reset, account rejects a forged return')

  await select('Vault', 'My vault')
  only(personal)
  await click('Favorite')
  assert.ok(item(personal).favorite)
  await click('Archive item')
  assert.ok(item(personal).archived)
  await click('Archive')
  await click('Move to trash')
  await click('Confirm trash')
  await click('Trash')
  await click('Restore')
  assert.ok(!item(personal).deleted && item(personal).archived)
  await click('Archive')
  await click('Unarchive')
  await click('All items')
  await click('Folders')
  assert.ok(item(personal).folderId)
  await click('Remove folder')
  assert.ok(!item(personal).folderId && !vault.folders().length)
  await click('Back to vault')
  await select('Vault', 'My vault')
  only(personal)
  disabled('New item')
  vault.create(2)
  assert.equal(vault.screen(), 'list')
  const data = { items: vault.items(), folders: vault.folders(), prefs: vault.prefs() }
  for (const items of [[...data.items, {...item(personal), id: crypto.randomUUID()}],
    data.items.map(row => row.id === original ? {...row, name: 'ONLY_SYNTHETIC_invalid'} : row)]) {
    await assert.rejects(vault.profile.save(data, {...data, items}), /Choose an organization/)
  }
  await click(personal)
  disabled('Save')
  await click('Show notes')
  assert.ok(find('textview', 'Notes').props.text === 'ONLY_SYNTHETIC_contents' &&
    find('textview', 'Notes').props.editable === false)
  await enter('Notes', 'ONLY_SYNTHETIC_invalid', 'textview')
  await click('Custom fields')
  assert.ok(!find('button', 'Add text'))
  await click('Folder & notes')
  assert.equal(find('toggle', 'Favorite').props.enabled, false)
  await click('Show notes')
  assert.equal(find('textview', 'Notes').props.text, 'ONLY_SYNTHETIC_contents')
  await click('Share item')
  await select('Destination organization', team.name)
  await change(mine, true)
  disabled('Move to organization')
  await change('Confirm ownership transfer', true)
  await click('Move to organization')
  assert.ok(item(personal)?.id === original && count('PUT /api/ciphers/:id/share') === 1)
  own(personal)
  only(personal)
  await click('Move to trash')
  await click('Confirm trash')
  assert.ok(!vault.results().length)
  await click('Trash')
  await click('Restore')
  await click('All items')
  own(personal)
  console.log('PASS managed personal edit and creation guards, explicit transfer, trash and restore')

  const filename = 'bitwarden-import-synthetic.csv'
  vault.storage.persistent = true
  vault.storage.csvFiles = () => [filename]
  vault.storage.csv = file => {
    assert.equal(file, filename)
    return 'folder,type,name,notes,login_username,login_password\nONLY_SYNTHETIC_dir,note,' +
      imported + ',ONLY_SYNTHETIC_note,,'
  }
  await click('Favorites')
  await click('All items')
  await click('Import data')
  await click('Bitwarden CSV')
  await click('Continue import')
  await select('CSV file', filename)
  await click('Preview import')
  const destinations = find('dropdown', 'Import destination').props.items.map(row => row.label)
  assert.ok(!destinations.includes('My vault') && destinations.includes('Choose a destination'))
  const confirm = 'Confirm server import'
  disabled(confirm)
  const batch = vault.preview()
  for (const [organizationId, collectionId] of [['', ''], [owner.id, id], [team.id, folder.id]]) {
    await assert.rejects(vault.profile.importBatch(batch, {organizationId, collectionId}, vault.prefs()),
      /Invalid or incomplete encrypted import/)
  }
  await select('Import destination', team.name)
  assert.ok(!find('dropdown', 'Shared folder') && shows(mine))
  disabled(confirm)
  await change('Confirm sharing imported items', true)
  await click(confirm)
  assert.equal(count('POST /api/ciphers/import'), 0)
  assert.equal(count('POST /api/ciphers/import-organization'), 1)
  assert.ok(vault.screen() === 'list' && vault.myItemsId() === id)
  own(imported)
  assert.ok(vault.folders().some(row => row.id === item(imported).folderId && row.name === 'ONLY_SYNTHETIC_dir'))
  assert.equal(vault.results().length, 2)
  console.log('PASS managed CSV destination, explicit import consent and private folder mapping')

  await click('Lock vault')
  locked()
  for (const key of ['type', 'id']) {
    setFault(data => {
      const [first, second] = data.collections.filter(row => row.organizationId === team.id)
      const old = first[key]
      first[key] = second[key]
      second[key] = old
    })
    await signIn(password)
    locked()
  }
  console.log('PASS first sync rejects swapped default and ordinary collection IDs and types')
  const reopen = async () => {
    await signIn(password)
    await select('Vault', team.name)
    await click(mine)
    own(imported)
    own(personal)
    assert.equal(vault.results().length, 2)
    assert.ok(!vault.results().includes(item(name)))
  }
  await reopen()
  setFault(data => { data.collections = data.collections.filter(row => row.organizationId !== owner.id) })
  await click('Sync now')
  disabled('Import data')
  await assert.rejects(vault.profile.importBatch(batch, {organizationId: team.id, collectionId: id}, vault.prefs()),
    /Invalid or incomplete encrypted import/)
  await click('Sync now')
  assert.ok(vault.canImport())
  const replaceDefault = data => {
    const replacement = crypto.randomUUID()
    data.collections.find(row => row.id === id).id = replacement
    for (const row of data.ciphers) {
      if (row.collectionIds) row.collectionIds = row.collectionIds.map(value => value === id ? replacement : value)
    }
  }
  for (const damage of [replaceDefault, data => { data.policies = [] }, data => {
    data.profile.organizations = data.profile.organizations.filter(row => row.id !== team.id)
    data.collections = data.collections.filter(row => row.organizationId !== team.id)
    data.ciphers = data.ciphers.filter(row => row.organizationId !== team.id)
    data.policies = []
  }]) {
    setFault(damage)
    await click('Sync now')
    locked()
    await reopen()
  }
  await click('Lock vault')
  locked()
  console.log('PASS relogin and fail-closed sync on replaced collection, missing policy or revoked membership')
}
