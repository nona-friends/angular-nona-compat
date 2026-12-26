import assert from 'node:assert/strict'

// These strings only exercise wire-to-SDK mapping. No live account, requests
// or cryptographic operations are involved in these parser checks.
const marker = 'synthetic-only'
const id = n => 'ab000000-0000-4000-8000-' + String(n).padStart(12, '0')
const email = marker + '@example.invalid'
const date = '2024-02-29T12:34:56.1234567+02:00'
const profile = {
  object: 'profile', id: id(1).toUpperCase(), email: email.toUpperCase(), organizations: [],
  organizationsNew: null, providers: [], providerOrganizations: null, forcePasswordReset: false,
  accountKeys: {
    publicKeyEncryptionKeyPair: { publicKey: marker, wrappedPrivateKey: marker, signedPublicKey: null },
    signatureKeyPair: null, securityState: null,
  },
}
const base = {
  object: 'cipherDetails', name: marker, edit: true, viewPassword: null, creationDate: date,
  revisionDate: date, folderId: null, collectionIds: null, attachments: null, organizationId: null,
}
const login = {
  ...base, id: id(3), folderId: id(2).toUpperCase(), type: 1, reprompt: 1, favorite: true,
  permissions: { delete: true, restore: true }, archivedDate: date, deletedDate: null,
  login: {
    username: marker, password: marker, passwordRevisionDate: date, totp: null,
    autofillOnPageLoad: false, httpAuthenticationEnabled: true, fido2Credentials: [],
    uri: marker, uris: [{ uri: marker, uriChecksum: marker, match: 0 }, { uri: marker, match: null }],
  },
  fields: [{ type: 3, name: marker, linkedId: 101, value: null }],
  passwordHistory: [{ password: marker, lastUsedDate: date }],
}
const blob = { ...base, id: id(4), type: 2, name: null, key: marker, data: marker, secureNote: null }
const send = {
  object: 'send', id: id(5), type: 0, authType: 2, name: marker, key: marker, accessId: null,
  text: { text: marker, hidden: true }, file: null, data: null, emails: null, password: null,
  accessCount: 0, maxAccessCount: null, revisionDate: date, deletionDate: date, expirationDate: null,
}
const snapshot = {
  object: 'sync', profile, collections: [], policies: null, userDecryption: { v2UpgradeToken: null },
  folders: [{ object: 'folder', id: id(2), name: marker, revisionDate: date }],
  ciphers: [login, blob], sends: [send],
}

export function exerciseSync(parseSync) {
  assert.ok(typeof parseSync === 'function', 'Missing sync witness')
  // The function and its results can belong to a different VM realm. Compare
  // primitive conditions only, and never attach payloads to assertion errors.
  function accept(value, label) {
    try { return parseSync(value, id(1), email) } catch { assert.fail('Rejected valid sync: ' + label) }
  }
  function reject(value, label) {
    const before = JSON.stringify(value)
    let message
    try { parseSync(value, id(1), email) } catch (error) { message = error?.message }
    assert.ok(typeof message === 'string' && message.startsWith('Invalid or unsupported sync response: ') &&
      message.length < 120 && !message.toLowerCase().includes(marker) && !message.toLowerCase().includes('ab000000-'),
    'Expected a safe sync refusal: ' + label)
    assert.ok(JSON.stringify(value) === before, 'Mutated rejected response: ' + label)
  }

  const empty = accept({ Profile: { Id: id(1), Email: email }, Ciphers: [], Folders: [], Sends: [] }, 'empty')
  assert.ok(empty.ciphers.length === 0 && empty.folders.length === 0 && empty.sends.length === 0)
  const input = structuredClone(snapshot)
  const result = accept(input, 'personal V1')
  assert.ok(JSON.stringify(input) === JSON.stringify(snapshot), 'Mutated response')
  const [item, sealed] = result.ciphers
  const [text] = result.sends
  assert.ok(result.folders.length === 1 && result.folders[0].name === marker && item.folderId === id(2))
  assert.ok(item.id === id(3) && item.favorite && item.reprompt === 1 && item.collectionIds.length === 0 &&
    item.viewPassword && item.permissions.restore && item.archivedDate === date && item.deletedDate === undefined)
  assert.ok(item.login.password === marker && item.login.totp === undefined && item.login.uris[0].match === 0 &&
    item.login.uris[0].uriChecksum === marker && item.login.uris[1].match === undefined &&
    item.login.autofillOnPageLoad === false && item.login.httpAuthenticationEnabled === true)
  assert.ok(item.fields[0].linkedId === 101 && item.fields[0].value === undefined &&
    item.passwordHistory[0].lastUsedDate === date && item.passwordHistory[0].password === marker)
  assert.ok(sealed.data === marker && sealed.key === marker && sealed.name === undefined &&
    sealed.secureNote === undefined && sealed.folderId === undefined)
  assert.ok(text.type === 0 && text.authType === 2 && text.text.hidden && text.text.text === marker &&
    text.accessCount === 0 && text.maxAccessCount === undefined && text.expirationDate === undefined &&
    text.file === undefined && text.password === undefined && text.emails === undefined && text.disabled === false)
  input.ciphers[0].login.uris.length = 0
  input.sends[0].text.hidden = false
  assert.ok(item.login.uris.length === 2 && text.text.hidden, 'Retained references to the source response')

  const kinds = [
    { secureNote: { type: 0 } }, { card: { number: marker } }, { identity: { SSN: marker } },
    { sshKey: { privateKey: marker, keyFingerprint: marker } }, { bankAccount: { iban: marker } },
    { driversLicense: { issueDate: marker } }, { passport: { surname: marker } },
  ]
  const mapped = accept({
    ...snapshot, ciphers: kinds.map((payload, index) => ({ ...base, id: id(index + 10), type: index + 2, ...payload })),
  }, 'field-level payloads').ciphers
  assert.ok(mapped.length === 7 && mapped[0].secureNote.type === 0 && mapped[1].card.number === marker &&
    mapped[2].identity.ssn === marker && mapped[3].sshKey.fingerprint === marker &&
    mapped[4].bankAccount.iban === marker && mapped[5].driversLicense.issueDate === marker &&
    mapped[6].passport.surname === marker)

  for (const key of ['ciphers', 'folders', 'sends']) {
    const missing = { ...snapshot }
    delete missing[key]
    reject(missing, 'missing ' + key)
    for (const bad of [null, {}, [null]]) reject({ ...snapshot, [key]: bad }, 'malformed ' + key)
    const rows = snapshot[key]
    reject({ ...snapshot, [key]: [...rows, { ...rows[0], id: rows[0].id.toUpperCase() }] }, 'duplicate ' + key)
  }
  for (const patch of [
    { object: 'error' }, { profile: null }, { Profile: profile }, { continuationToken: marker },
    { collections: [{}] }, { policiesNew: [{}] }, { userDecryption: { v2UpgradeToken: {} } },
    { folders: [] }, { folders: [{ ...snapshot.folders[0], name: null }] },
  ]) reject({ ...snapshot, ...patch }, 'envelope ' + Object.keys(patch)[0])
  for (const patch of [
    { id: id(9) }, { email: 'other-' + email }, { id: null }, { email: null }, { organizations: [{}] },
    { organizationsNew: [{}] }, { providers: [{}] }, { forcePasswordReset: true }, { usesKeyConnector: true },
    { accountKeys: { ...profile.accountKeys, signatureKeyPair: {}, securityState: {} } },
  ]) reject({ ...snapshot, profile: { ...profile, ...patch } }, 'profile ' + Object.keys(patch)[0])
  for (const patch of [
    { id: marker }, { folderId: id(9) }, { organizationId: id(9) }, { collectionIds: [id(9)] },
    { type: 9 }, { type: '1' }, { name: null }, { login: null }, { card: {} }, { partialData: marker },
    { attachments: [{}] }, { edit: false }, { viewPassword: false }, { permissions: { delete: false, restore: true } },
    { reprompt: 2 }, { favorite: 1 }, { creationDate: '2025-02-29T00:00:00Z' }, { revisionDate: null },
    { fields: [{ type: 3, linkedId: 300 }] }, { passwordHistory: [{ password: marker }] },
    { login: { fido2Credentials: [{}] } }, { login: { uris: [{ uri: marker, match: 6 }] } },
    { login: { [marker]: marker } }, { Name: marker }, { data: marker, key: marker },
  ]) reject({ ...snapshot, ciphers: [blob, { ...login, ...patch }] }, 'cipher ' + Object.keys(patch)[0])
  for (const patch of [{ key: null }, { data: {} }, { data: '' }, { secureNote: { type: 0 } }, { notes: marker }]) {
    reject({ ...snapshot, ciphers: [login, { ...blob, ...patch }] }, 'blob ' + Object.keys(patch)[0])
  }
  for (const patch of [
    { type: 1 }, { type: 2 }, { type: '0' }, { authType: 0 }, { authType: 1 }, { authType: null },
    { authType: '2' }, { password: marker }, { emails: marker }, { file: {} }, { data: {} }, { text: null },
    { text: { hidden: 1 } }, { accessCount: -1 }, { maxAccessCount: 1.5 }, { deletionDate: null }, { key: null },
  ]) reject({ ...snapshot, sends: [{ ...send, ...patch }] }, 'Send ' + Object.keys(patch)[0])
}
