import assert from 'node:assert/strict'

// Exercise the native file-picker boundary without reading any user directory.
export async function exerciseServerImport({vault, click, enter, select, change, dispatch, find, item, count,
  password, signIn, locked, setFault}) {
  const path = 'ONLY_SYNTHETIC_dir/Проект'
  const name = 'ONLY_SYNTHETIC_import'
  const note = 'ONLY_SYNTHETIC_item'
  const shared = 'ONLY_SYNTHETIC_shared'
  const filename = 'bitwarden-import-synthetic.csv'
  const header = 'folder,type,name,notes,login_username,login_password\n'
  let csv = header + path + ',login,' + name + ',ONLY_SYNTHETIC_note,ONLY_SYNTHETIC_user,ONLY_SYNTHETIC_pass\n' +
    ',note,' + note + ',ONLY_SYNTHETIC_content,,'
  const files = vault.storage
  files.persistent = true
  files.csvFiles = () => ['bitwarden-import-empty.csv', filename]
  files.csv = file => { assert.equal(file, filename); return csv }
  await click('Favorites')
  await click('All items')
  const choose = async format => {
    await click('Import data')
    await click(format)
    await click('Continue import')
  }
  const stage = async () => {
    await choose('Bitwarden CSV')
    await select('CSV file', filename)
    await click('Preview import')
    assert.ok(find('dropdown', 'Import destination'))
  }
  const confirm = 'Confirm server import'
  const allow = 'Confirm sharing imported items'
  const disabled = () => assert.equal(find('button', confirm)?.props.enabled, false)
  const before = vault.items().length
  const foldersBefore = vault.folders().length
  const personal = 'POST /api/ciphers/import'
  const organization = 'POST /api/ciphers/import-organization'
  await stage()
  await click('Back to file')
  assert.equal(vault.preview(), null)
  await click('Preview import')
  await click('Cancel')
  assert.equal(vault.preview(), null)
  assert.equal(count(personal) + count(organization), 0)
  await stage()
  await click(confirm)
  assert.equal(vault.screen(), 'list')
  assert.equal(count(personal), 1)
  assert.equal(vault.items().length, before + 2)
  assert.equal(vault.folders().length, foldersBefore + 2)
  const dir = vault.folders().find(row => row.name === path).id
  assert.ok(!item(name).organizationId && item(name).folderId === dir)
  assert.ok(item(name).fields.password === 'ONLY_SYNTHETIC_pass')
  assert.ok(!item(note).folderId && item(note).notes === 'ONLY_SYNTHETIC_content')
  assert.ok(!vault.preview() && !vault.importFile() && !vault.files().length)
  console.log('PASS personal encrypted batch, cancel, back, folder indexes, fresh IDs and clear after sync')

  csv = header + path + ',note,' + shared + ',ONLY_SYNTHETIC_shared_text,,'
  await stage()
  await select('Import destination', 'Test team 1')
  disabled()
  await select('Shared folder', 'Folder · ONLY_SYNTHETIC_A')
  await change(allow, true)
  await select('Shared folder', 'Folder · ONLY_SYNTHETIC_A/Проект')
  disabled()
  await change(allow, true)
  await select('Import destination', 'My vault')
  assert.ok(!find('toggle', allow))
  await select('Import destination', 'Test team 1')
  disabled()
  await select('Shared folder', 'Folder · ONLY_SYNTHETIC_A/Проект')
  disabled()
  await change(allow, true)
  await click(confirm)
  assert.equal(count(organization), 1)
  assert.equal(vault.screen(), 'list')
  const team = vault.teams().find(row => row.name === 'Test team 1').id
  const folder = vault.collections().find(row => row.name === 'ONLY_SYNTHETIC_A/Проект').id
  const checkTeam = () => {
    const row = item(shared)
    assert.ok(row.organizationId === team && row.collectionIds.length === 1 && row.collectionIds[0] === folder)
    assert.ok(row.folderId === dir && row.notes === 'ONLY_SYNTHETIC_shared_text')
    assert.equal(vault.items().length, before + 3)
    assert.equal(vault.folders().length, foldersBefore + 2)
  }
  checkTeam()
  assert.ok(vault.owner() === team && vault.sharedId() === folder)
  assert.ok(vault.visible().some(row => row.name === shared) && !vault.visible().some(row => row.name === name))
  await click('Lock vault')
  locked()
  await signIn(password)
  checkTeam()
  console.log('PASS shared import, explicit ownership consent, existing folder, memberships after new sign-in')

  const backupPassword = 'ONLY_SYNTHETIC_encrypted_backup'
  let backup, backupName
  files.exportFile = (id, data) => {
    backup = data
    backupName = 'bitwarden-export-' + id + '.json'
    return backupName
  }
  // A shared folder is selected, but a personal export must contain no team records.
  await select('Vault', 'Test team 1')
  await select('Shared folder', 'Folder · ONLY_SYNTHETIC_A/Проект')
  await click('Export vault')
  await enter('Test password', password, 'password')
  await click('Verify password')
  const included = vault.items().filter(row => !row.deleted && !row.organizationId && row.type <= 5)
  const counts = vault.exportCounts()
  assert.ok(counts.shared > 0 && counts.included === included.length)
  if (counts.excluded) {
    assert.ok(!find('button', 'Export'))
    await change('Allow partial export', true)
  }
  assert.equal(find('button', 'Export').props.enabled, false)
  await enter('File password', backupPassword, 'password')
  await enter('Confirm file password', backupPassword, 'password')
  assert.ok(find('button', 'Export').props.enabled)
  await dispatch('password', 'Confirm file password', 'activate', {})
  assert.ok(!find('password', 'File password') && !find('button', 'Export'))
  assert.ok(backup && !backup.includes('ONLY_SYNTHETIC_'), 'Unable to export synchronized personal items')
  await click('Back to vault')
  await select('Vault', 'My vault')
  files.backupFiles = () => [backupName]
  const envelope = JSON.parse(backup)
  assert.equal(envelope.kdfType, 0)
  assert.equal(envelope.kdfIterations, 600000)
  files.backup = () => JSON.stringify({ ...envelope, kdfIterations: 600001 })
  await choose('Bitwarden encrypted JSON')
  await enter('Export password', backupPassword, 'password')
  await click('Preview backup')
  assert.ok(!vault.preview() && !find('password', 'Export password').props.text)
  files.backup = file => { assert.equal(file, backupName); return backup }
  await enter('Export password', backupPassword, 'password')
  await click('Preview backup')
  assert.equal(vault.preview()?.items.length, included.length)
  assert.ok(vault.preview().items.every(row => included.some(entry => entry.name === row.name)))
  assert.equal(vault.preview().folders.length, 0)
  await click(confirm)
  const copies = vault.items().filter(row => row.name === name)
  assert.equal(copies.length, 2)
  assert.notEqual(copies[0].id, copies[1].id)
  assert.ok(copies.every(row => !row.organizationId && row.folderId === dir &&
    row.fields.password === 'ONLY_SYNTHETIC_pass'))
  assert.equal(vault.items().filter(row => row.name === shared).length, 1)
  console.log('PASS personal-only V2 export and password-protected JSON import without duplicating folders')

  // The write succeeds. Corrupt only the following response: accepting this
  // snapshot would report success while silently misfiling the new note.
  const last = 'ONLY_SYNTHETIC_final'
  csv = header + path + ',note,' + last + ',ONLY_SYNTHETIC_final_content,,'
  await stage()
  setFault(data => { delete data.ciphers.at(-1).folderId })
  await click(confirm)
  locked()
  assert.ok(!vault.preview() && !vault.importFile() && !vault.files().length)
  await signIn(password)
  assert.ok(item(last)?.folderId === dir)
  assert.equal(vault.items().length, before + 4 + included.length)
  assert.equal(count(personal), 3)
  assert.equal(count(organization), 1)
  console.log('PASS failed folder verification locks before reporting success and does not replay')
}
