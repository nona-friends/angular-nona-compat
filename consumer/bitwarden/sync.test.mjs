import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'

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

// Mirror the isolated server's confirmed owner memberships and sync rows.
// Team 1 has two assignments, team 2 owns a trashed item, team 3 is empty.
function sharedSnapshot() {
  const input = structuredClone(snapshot)
  input.profile.organizations = [1, 2, 3].map(n => ({
    id: id(20 + n).toUpperCase(), organizationUserId: id(30 + n).toUpperCase(),
    userId: id(1).toUpperCase(), name: 'Test team ' + n, key: marker + '-team-' + n,
    status: 2, type: 0, enabled: true, hasPublicAndPrivateKeys: true,
    usePasswordManager: true, permissions: {}, limitCollectionCreation: false,
    limitCollectionDeletion: false, limitItemDeletion: false, useMyItems: false,
  }))
  input.collections = [21, 21, 22].map((owner, i) => ({
    object: 'collectionDetails', id: id(41 + i).toUpperCase(), organizationId: id(owner),
    name: marker + '-collection-' + i, type: 0, manage: true, readOnly: false,
    hidePasswords: false, hasEnabledAccessRule: false,
  }))
  const rights = { object: 'cipher', edit: true, viewPassword: true, organizationUseTotp: false,
    permissions: { delete: true, restore: true } }
  input.ciphers.push(
    { ...structuredClone(login), ...rights, id: id(51), key: marker, archivedDate: null,
      organizationId: id(21), collectionIds: [id(42).toUpperCase(), id(41)] },
    { ...blob, ...rights, id: id(52), deletedDate: date, organizationId: id(22).toUpperCase(),
      collectionIds: [id(43)] },
  )
  return input
}

// Keep both owner organizations. The last membership is a confirmed User,
// with the regular collection deliberately listed before My items.
const memberFlags = {
  type: 2, useMyItems: true, usePolicies: true, isProviderUser: false,
  limitCollectionCreation: true, limitCollectionDeletion: true,
}
function managedSnapshot() {
  const value = sharedSnapshot()
  Object.assign(value.profile.organizations[2], memberFlags)
  value.policies = [{
    id: id(61).toUpperCase(), organizationId: id(23), type: 5, enabled: true,
    data: { enableIndividualItemsTransfer: false }, revisionDate: date,
  }]
  for (const type of [0, 1]) {
    value.collections.push({
      ...value.collections[0], id: id(44 + type).toUpperCase(), organizationId: id(23),
      name: marker + '-managed-' + type, type, manage: false,
    })
  }
  return value
}

function exerciseMyItems(accept, reject) {
  const input = managedSnapshot()
  input.ciphers.push({ ...structuredClone(input.ciphers[2]), id: id(53),
    organizationId: id(23), collectionIds: [id(44), id(45).toUpperCase()] })
  const parsed = accept(input, 'My items alongside personal and owner items')
  const team = parsed.teams.find(row => row.id === id(23))
  assert.ok(team?.myItemsId === id(45) && team.memberId === id(33) &&
    parsed.teams.every(row => row === team || row.myItemsId === undefined))
  const memberRows = parsed.collections.filter(row => row.organizationId === id(23))
  assert.ok(memberRows.length === 2 && memberRows.every(row => row.manage === false &&
    row.readOnly === false && row.hidePasswords === false && row.hasEnabledAccessRule === false &&
    row.defaultUserCollectionEmail === undefined && row.name === marker + '-managed-' + row.type) &&
    memberRows.some(row => row.type === 1 && row.id === team.myItemsId) &&
    memberRows.some(row => row.type === 0 && row.id === id(44)))
  const item = parsed.ciphers.find(row => row.id === id(53))
  assert.ok(item?.organizationId === team.id && item.collectionIds.length === 2 &&
    item.collectionIds.includes(team.myItemsId) && item.collectionIds.includes(id(44)))
  const [policy] = parsed.policies
  assert.ok(parsed.policies.length === 1 && policy.id === id(61) && policy.organizationId === team.id &&
    policy.type === 5 && policy.enabled === true && policy.revisionDate === date &&
    policy.data === JSON.stringify({ enableIndividualItemsTransfer: false }))
  const contexts = parsed.contexts.filter(row => row.id === team.id)
  assert.ok(contexts.length === 1 && contexts[0].status === 2 && contexts[0].role === 2 &&
    contexts[0].enabled === true && contexts[0].usePolicies === true && contexts[0].isProviderUser === false)
  for (const owner of [id(21), id(22)]) {
    const context = parsed.contexts.find(row => row.id === owner)
    assert.ok(context?.role === 0 && context.usePolicies === false && context.isProviderUser === false)
  }

  // Losing access to the shared collection must not discard the default one.
  input.collections.splice(3, 1)
  input.ciphers.at(-1).collectionIds = [id(45)]
  const reduced = accept(input, 'My items after losing shared access')
  assert.ok(reduced.teams.find(row => row.id === id(23))?.myItemsId === id(45) &&
    !reduced.collections.some(row => row.id === id(44)) && reduced.collections.some(row => row.id === id(45)))
  input.policies[0].enabled = false
  input.profile.organizations[2].type = 0
  input.collections.at(-1).manage = true
  assert.ok(policy.enabled && contexts[0].role === 2 && memberRows.every(row => !row.manage),
    'Retained mutable membership or policy data')

  // No cipher references these two rows: rejection must come from validating
  // the grant, not merely from a dangling assignment on an item.
  function deny(change, label) {
    const value = managedSnapshot()
    change(value)
    reject(value, label)
  }
  for (const patch of [
    { userId: id(99) }, { status: 1 }, { type: 0 }, { type: 1 }, { type: '2' }, { enabled: false },
    { useMyItems: false }, { usePolicies: false }, { isProviderUser: true }, { isProviderUser: null },
    { limitCollectionCreation: false }, { limitCollectionDeletion: false }, { limitItemDeletion: true },
    { permissions: { manageUsers: true } }, { usePasswordManager: false }, { hasPublicAndPrivateKeys: false },
  ]) deny(value => Object.assign(value.profile.organizations[2], patch), 'managed member ' + Object.keys(patch)[0])
  deny(value => { delete value.policies }, 'missing ownership policy')
  deny(value => { value.policies = [] }, 'empty ownership policies')
  deny(value => { value.policies.push({ ...value.policies[0], id: id(62) }) }, 'extra ownership policy')
  deny(value => {
    Object.assign(value.profile.organizations[1], memberFlags)
    Object.assign(value.collections[2], { type: 1, manage: false })
    value.policies.push({ ...value.policies[0], id: id(62), organizationId: id(22) })
  }, 'two independently managed memberships')
  for (const patch of [
    { id: null }, { organizationId: id(21) }, { organizationId: id(99) }, { type: 3 }, { type: '5' },
    { enabled: false }, { enabled: 1 }, { revisionDate: null }, { data: {} },
    { data: { enableIndividualItemsTransfer: true } },
    { data: { enableIndividualItemsTransfer: false, extra: true } },
  ]) deny(value => Object.assign(value.policies[0], patch), 'ownership policy ' + Object.keys(patch)[0])
  deny(value => { value.collections.pop() }, 'missing My items')
  deny(value => { value.collections[3].type = 1 }, 'duplicate My items')
  deny(value => { value.collections[3].organizationId = id(21) }, 'member row on owner team')
  deny(value => { value.collections[3].manage = true }, 'elevated shared access')
  deny(value => {
    value.collections[3].id = id(41)
    value.collections[0].id = id(44)
  }, 'swapped owner and member assignments')
  deny(value => { value.profile.organizations[0].usePolicies = true }, 'ownership policy on an owner')
  deny(value => { value.profile.organizations[0].isProviderUser = true }, 'implicit provider access')
  deny(value => { value.ciphers[2].collectionIds = [id(45)] }, 'foreign My items assignment')
  for (const patch of [
    { id: '' }, { id: id(44) }, { organizationId: id(21) }, { organizationId: id(99) }, { name: ' ' },
    { type: 0 }, { type: 2 }, { type: '1' }, { manage: true }, { readOnly: true }, { hidePasswords: true },
    { hasEnabledAccessRule: true }, { defaultUserCollectionEmail: email }, { defaultUserCollectionEmail: 'other-' + email },
  ]) deny(value => Object.assign(value.collections[4], patch), 'My items collection ' + Object.keys(patch)[0])
}

export function exerciseSync(parseSync) {
  assert.ok(typeof parseSync === 'function', 'Missing sync witness')
  // The function and its results can belong to a different VM realm. Compare
  // primitive conditions only, and never attach payloads to assertion errors.
  function accept(value, label) {
    const before = structuredClone(value)
    let result
    try { result = parseSync(value, id(1), email) } catch { assert.fail('Rejected valid sync: ' + label) }
    assert.ok(isDeepStrictEqual(value, before), 'Mutated accepted response: ' + label)
    return result
  }
  function reject(value, label) {
    const before = structuredClone(value)
    let message
    try { parseSync(value, id(1), email) } catch (error) { message = error?.message }
    assert.ok(typeof message === 'string' && message.startsWith('Invalid or unsupported sync response: ') &&
      message.length < 120 && !message.toLowerCase().includes(marker) && !message.toLowerCase().includes('ab000000-'),
    'Expected a safe sync refusal: ' + label)
    assert.ok(isDeepStrictEqual(value, before), 'Mutated rejected response: ' + label)
  }

  const empty = accept({ Profile: { Id: id(1), Email: email }, Ciphers: [], Folders: [], Sends: [] }, 'empty')
  assert.ok(empty.ciphers.length === 0 && empty.folders.length === 0 && empty.sends.length === 0)
  assert.ok(empty.teams.length === 0 && empty.collections.length === 0 && empty.organizationKeys.size === 0)
  assert.ok(empty.policies.length === 0 && empty.contexts.length === 0)
  const input = structuredClone(snapshot)
  const result = accept(input, 'personal V1')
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

  const shared = sharedSnapshot()
  const parsed = accept(shared, 'mixed personal and organization vaults')
  assert.ok(parsed.teams.length === 3 && parsed.organizationKeys.size === 3)
  for (const n of [1, 2, 3]) {
    const team = parsed.teams.find(row => row.id === id(20 + n))
    assert.ok(team?.memberId === id(30 + n) && team.name === 'Test team ' + n &&
      parsed.organizationKeys.get(team.id) === marker + '-team-' + n && !('key' in team),
    'Wrong owner projection or key mapping')
  }
  assert.ok(parsed.collections.length === 3 && parsed.collections.every((row, i) =>
    row.id === id(41 + i) && row.organizationId === id(i === 2 ? 22 : 21) &&
    row.name === marker + '-collection-' + i && row.type === 0 && row.manage === true &&
    row.readOnly === false && row.hidePasswords === false && row.hasEnabledAccessRule === false))
  const [personal, , owned, trashed] = parsed.ciphers
  assert.ok(!personal.organizationId && !personal.collectionIds.length)
  assert.ok(owned.organizationId === id(21) && owned.folderId === id(2) &&
    owned.collectionIds.length === 2 && owned.collectionIds[0] === id(42) && owned.collectionIds[1] === id(41) &&
    owned.edit && owned.viewPassword && owned.permissions.delete && owned.permissions.restore)
  assert.ok(trashed.organizationId === id(22) && trashed.deletedDate === date &&
    trashed.collectionIds.length === 1 && trashed.collectionIds[0] === id(43))
  shared.profile.organizations[0].name = marker
  shared.profile.organizations[0].key = marker
  shared.collections[0].name = marker
  shared.ciphers[2].collectionIds.length = 0
  shared.ciphers[2].permissions.delete = false
  assert.ok(parsed.teams[0].name === 'Test team 1' && parsed.organizationKeys.get(id(21)) === marker + '-team-1' &&
    parsed.collections[0].name === marker + '-collection-0' && owned.collectionIds.length === 2 &&
    owned.permissions.delete && trashed.permissions.delete, 'Retained mutable sharing input')

  function rejectShared(change, label) {
    const value = sharedSnapshot()
    change(value)
    reject(value, label)
  }
  rejectShared(value => { delete value.collections }, 'missing collection table for owner')
  rejectShared(value => { delete value.profile.organizations }, 'collections without memberships')
  rejectShared(value => { delete value.profile.organizations[2].userId }, 'owner missing on empty team')
  rejectShared(value => { delete value.ciphers[2].organizationId }, 'assignment without an owner')
  rejectShared(value => { delete value.ciphers[2].permissions }, 'missing rights on owned cipher')
  rejectShared(value => { delete value.ciphers[2].viewPassword }, 'implicit password access on owned cipher')
  rejectShared(value => { value.collections.pop() }, 'missing collection on trashed item')
  rejectShared(value => { value.collections[2].organizationId = id(21) }, 'foreign collection on trashed item')
  rejectShared(value => { value.collections.push({ ...value.collections[0], id: id(41), organizationId: id(22) }) },
    'duplicate collection across teams')
  for (const patch of [
    { id: id(21) }, { organizationUserId: id(31) }, { name: 'Test team 1' },
    { name: 'Test team 4' }, { userId: null }, { userId: id(99) }, { organizationUserId: null },
    { key: '' }, { key: null }, { type: 1 }, { type: 2 }, { type: 3 }, { type: '0' }, { type: null },
    { status: 0 }, { status: 1 }, { status: '2' }, { enabled: false }, { hasPublicAndPrivateKeys: false },
    { usePasswordManager: false }, { useMyItems: true }, { limitCollectionCreation: true },
    { limitCollectionDeletion: true }, { limitItemDeletion: true }, { permissions: null },
    { permissions: { manageUsers: true } }, { UserId: id(1) },
  ]) {
    // Target the empty team so invalid membership alone must cause rejection.
    rejectShared(value => Object.assign(value.profile.organizations[2], patch), 'membership ' + Object.keys(patch)[0])
  }
  for (const patch of [
    { object: 'collectionAccessDetails' }, { type: 1 }, { type: '0' }, { type: null },
    { organizationId: null }, { organizationId: id(99) }, { name: null }, { manage: false }, { manage: 1 },
    { readOnly: true }, { readOnly: null }, { hidePasswords: true }, { hidePasswords: null },
    { hasEnabledAccessRule: true }, { externalId: marker }, { defaultUserCollectionEmail: email },
    { OrganizationId: id(21) },
  ]) {
    // An unassigned collection must be validated independently of cipher references.
    rejectShared(value => value.collections.push({ ...value.collections[0], id: id(44), ...patch }),
      'collection ' + Object.keys(patch)[0])
  }
  for (const patch of [
    { organizationId: null }, { organizationId: id(99) }, { organizationId: id(22) },
    { collectionIds: null }, { collectionIds: [] }, { collectionIds: [id(99)] },
    { collectionIds: [id(41), id(43)] }, { collectionIds: [id(41), id(41).toUpperCase()] },
    { CollectionIds: [id(42)] }, { edit: false }, { viewPassword: false }, { viewPassword: null },
    { permissions: null }, { permissions: { delete: true } }, { permissions: { delete: false, restore: true } },
    { permissions: { delete: true, restore: false } }, { archivedDate: date },
  ]) {
    rejectShared(value => Object.assign(value.ciphers[2], patch), 'owned cipher ' + Object.keys(patch)[0])
  }

  exerciseMyItems(accept, reject)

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
