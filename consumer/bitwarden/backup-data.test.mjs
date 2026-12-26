import assert from 'node:assert/strict'

// Plain synthetic objects following the pinned SDK's JsonExport schema.
const marker = 'synthetic-only-backup'
const id = n => 'ab000000-0000-4000-8000-' + String(n).padStart(12, '0')
const created = '2024-02-29T01:02:03.004Z'
const revised = '2025-03-01T02:03:04.005Z'
const existing = Object.freeze([Object.freeze({ id: id(1), name: 'Работа' })])
const folders = [{ id: id(2), name: 'Работа' }, { id: id(3), name: 'Работа/Тест' }]
const common = {
  name: marker, folderId: null, organizationId: null, collectionIds: null, notes: null,
  favorite: false, reprompt: 0, passwordHistory: null, revisionDate: revised,
  creationDate: created, deletedDate: null,
}
const login = {
  ...common, id: id(4), type: 1, folderId: id(3).toUpperCase(), favorite: true, reprompt: 1,
  name: 'Почта 📥', notes: 'строка\n' + marker,
  login: {
    username: 'тест', password: ' ' + marker + ' ', totp: marker, fido2Credentials: [],
    uris: [{ uri: 'https://one.invalid', match: 0 }, { uri: 'https://two.invalid', match: 5 },
      { uri: 'https://three.invalid', match: null }],
  },
  fields: [
    { name: 'Текст', type: 0, value: marker, linkedId: null },
    { name: 'Hidden', type: 1, value: marker, linkedId: null },
    { name: 'Boolean', type: 2, value: 'false', linkedId: null },
    { name: 'Linked', type: 3, value: null, linkedId: 101 },
  ],
  passwordHistory: [{ password: marker, lastUsedDate: created }],
}
const note = { ...common, id: id(5), folderId: id(2), type: 2, secureNote: { type: 0 } }
const card = { ...common, id: id(6), type: 3, card: {
  cardholderName: marker, expMonth: '01', expYear: null, code: '000', brand: null, number: marker,
} }
const identity = { ...common, id: id(7), type: 4, deletedDate: revised, identity: {
  title: null, firstName: 'Имя', middleName: null, lastName: null, address1: null, address2: null,
  address3: null, city: null, state: null, postalCode: '001', country: null, company: null,
  email: null, phone: null, ssn: null, username: null, passportNumber: null, licenseNumber: marker,
} }
const ssh = { ...common, id: id(8), type: 5, sshKey: {
  privateKey: marker + '\n' + marker, publicKey: marker, keyFingerprint: marker,
} }
const snapshot = { encrypted: false, folders, items: [login, note, card, identity, ssh] }

export function exerciseBackupData(prepareBackup) {
  assert.ok(typeof prepareBackup === 'function', 'Missing personal backup parser')
  // Results may come from another VM. Never print a record in an assertion.
  function parse(data, current = existing) {
    try { return prepareBackup(data, current) }
    catch { assert.fail('Valid synthetic backup was rejected') }
  }
  function reject(data, current = existing) {
    const before = JSON.stringify(data)
    let message
    try { prepareBackup(data, current) } catch (error) { message = error?.message }
    assert.ok(message === 'Invalid or unsupported personal backup.', 'Expected a safe backup refusal')
    assert.ok(JSON.stringify(data) === before, 'Mutated rejected backup')
  }

  const input = structuredClone(snapshot)
  const { items, folders: added } = parse(input)
  assert.ok(JSON.stringify(input) === JSON.stringify(snapshot) && existing.length === 1)
  assert.ok(added.length === 1 && added[0].name === folders[1].name && items.length === 5)
  const ids = [...items, ...added].map(row => row.id)
  const old = new Set([...existing, ...folders, ...snapshot.items].map(row => row.id))
  assert.ok(new Set(ids).size === ids.length && ids.every(value =>
    /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value) && !old.has(value)))
  const [a, b, c, d, e] = items
  assert.ok(a.type === 1 && a.folderId === added[0].id && b.type === 2 && b.folderId === existing[0].id)
  assert.ok(a.name === login.name && a.notes === login.notes && a.favorite && a.reprompt &&
    !a.archived && !a.deleted && a.creationDate === created && a.revisionDate === revised)
  assert.ok(a.fields.username === login.login.username && a.fields.password === login.login.password &&
    a.fields.totp === marker && a.fields.uri === login.login.uris[0].uri && a.uriMatch === 0 &&
    a.additionalUris.length === 2 && a.additionalUris[0].match === 5 && a.additionalUris[1].match === undefined)
  assert.ok(a.customFields.length === 4 && a.customFields[1].value === marker &&
    a.customFields[2].value === 'false' && a.customFields[3].linkedId === 101 &&
    a.passwordHistory[0].password === marker && a.passwordHistory[0].lastUsedDate === created)
  assert.ok(!b.notes && !b.reprompt && !b.favorite && c.type === 3 && c.folderId === null &&
    c.fields.code === '000' && c.fields.expYear === undefined && c.fields.expMonth === '01')
  assert.ok(d.type === 4 && d.fields.postalCode === '001' && d.fields.licenseNumber === marker &&
    d.deleted && d.deletedDate === revised)
  assert.ok(e.type === 5 && e.fields.privateKey === ssh.sshKey.privateKey && e.fields.keyFingerprint === marker)
  input.items[0].fields[0].value = ''
  assert.ok(a.customFields[0].value === marker, 'Retained a mutable field from the source')
  const again = parse(snapshot, [...existing, ...added])
  assert.ok(!again.folders.length && again.items[0].folderId === added[0].id &&
    again.items.every(row => !ids.includes(row.id)))
  const empty = parse({ encrypted: false, folders: [], items: [] })
  assert.ok(!empty.items.length && !empty.folders.length)
  const sparse = parse({ encrypted: false, folders: [], items: [
    { ...common, id: id(4), type: 1, login: { username: null, password: null, totp: null, uris: [], fido2Credentials: [] } },
  ] })
  assert.ok(sparse.items.length === 1 && Object.keys(sparse.items[0].fields).length === 0)

  for (const bad of [null, [], {}, { ...snapshot, encrypted: true }, { ...snapshot, encrypted: 0 },
    { ...snapshot, [marker]: null }, { ...snapshot, folders: null }, { ...snapshot, items: null },
    { ...snapshot, folders: [folders[0]] }, { ...snapshot, folders: [...folders, folders[0]] },
    { ...snapshot, folders: [...folders, { id: id(9), name: folders[1].name }] },
    { ...snapshot, folders: [...folders, { id: id(1), name: marker }] },
    { ...snapshot, folders: [...folders, { id: id(9), name: 'работа' }] },
    { ...snapshot, folders: [...folders, { id: id(9), name: 'я'.repeat(513) }] },
    { ...snapshot, items: [login, { ...login, id: login.id.toUpperCase() }] },
  ]) reject(bad)
  reject(snapshot, [...existing, { id: id(9), name: existing[0].name }])
  reject(snapshot, [...existing, { id: existing[0].id, name: marker }])

  const badLogin = patch => reject({ ...snapshot, items: [note, { ...login, ...patch }] })
  for (const patch of [
    { id: marker }, { folderId: id(1) }, { organizationId: id(9) }, { collectionIds: [id(9)] },
    { favorite: 1 }, { name: ' ' }, { notes: '\0' }, { name: '\uD800' }, { reprompt: 2 },
    { name: 'A'.repeat(1025) }, { notes: 'b'.repeat(65536) },
    { archivedDate: revised }, { creationDate: '2025-02-29T00:00:00.000Z' }, { revisionDate: null },
    { deletedDate: marker }, { passwordHistory: [{ password: 1, lastUsedDate: created }] },
    { type: '1' }, { type: 6 }, { type: 7 }, { type: 8 }, { type: 2 }, { secureNote: { type: 0 } },
    { fields: null }, { fields: [{ ...login.fields[2], value: 'yes' }] },
    { fields: [{ ...login.fields[3], linkedId: 300 }] }, { fields: [{ ...login.fields[0], type: 9 }] },
    { fields: Array(101).fill(login.fields[0]) }, { passwordHistory: Array(6).fill(login.passwordHistory[0]) },
    { attachments: [{}] }, { login: null },
  ]) badLogin(patch)
  for (const patch of [
    { username: 1 }, { password: {} }, { fido2Credentials: [{}] }, { uris: [{ uri: marker, match: 6 }] },
    { uris: Array(101).fill(login.login.uris[0]) },
    { uris: [{ uri: null, match: null }] }, { uris: [{ uri: marker, match: '0' }] }, { [marker]: true },
  ]) badLogin({ login: { ...login.login, ...patch } })
  for (const bad of [
    { ...note, secureNote: { type: 1 } }, { ...card, card: { ...card.card, number: 0 } },
    { ...identity, identity: {} }, { ...ssh, sshKey: { ...ssh.sshKey, privateKey: null } },
  ]) reject({ ...snapshot, items: [login, bad] })

  const many = Array.from({ length: 1001 }, (_, n) => ({ id: id(100 + n), name: 'Group ' + n }))
  const notes = many.map((_, n) => ({ ...note, id: id(2000 + n), folderId: null }))
  const atLimit = parse({ encrypted: false, folders: many.slice(0, 1000), items: notes.slice(0, 1000) }, many)
  assert.ok(!atLimit.folders.length && atLimit.items.length === 1000)
  reject({ encrypted: false, folders: many, items: [] })
  reject({ encrypted: false, folders: [], items: notes })
}
