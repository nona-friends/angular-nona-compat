import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

// Check serialized envelopes and HTTP payloads without retaining or reporting their contents.
export const sealedSsh = text => typeof text === 'string' &&
  !/OPENSSH PRIVATE KEY|b3BlbnNzaC1rZXktdjE|ssh-ed25519|AAAAC3NzaC1lZDI1NTE5|SHA256:/.test(text)

function identity(fields) {
  const pem = /^-{5}BEGIN\x20OPENSSH\x20PRIVATE\x20KEY-{5}\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-{5}END\x20OPENSSH\x20PRIVATE\x20KEY-{5}\r?\n?$/
  assert.ok(typeof fields?.privateKey === 'string' && pem.test(fields.privateKey), 'Missing OpenSSH private key')
  const encoded = /^ssh-ed25519 ([A-Za-z0-9+/]{68})(?: [^\r\n]*)?$/.exec(fields.publicKey?.trim())?.[1]
  assert.ok(!!encoded, 'Invalid Ed25519 public key')
  const blob = Buffer.from(encoded, 'base64')
  assert.ok(blob.length === 51 && blob.readUInt32BE(0) === 11 &&
    blob.toString('utf8', 4, 15) === 'ssh-ed25519' && blob.readUInt32BE(15) === 32,
    'Invalid Ed25519 wire format')
  const fingerprint = 'SHA256:' + createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')
  assert.ok(fields.keyFingerprint === fingerprint, 'SSH fingerprint does not match the public key')
  // Retain only digests across the lock and sync boundaries.
  return { fingerprint, privateDigest: createHash('sha256').update(fields.privateKey).digest('hex') }
}

function inspect({ client, find, all }) {
  const fields = client.instance.editor()?.draft.fields
  const result = identity(fields)
  assert.ok(find('button', 'Show private key') && !find('button', 'Hide private key') &&
    !find('textview', 'Private key') && !find('entry', 'Private key') && !find('password', 'Private key'),
    'Private key must start hidden')
  for (const kind of ['text', 'entry', 'password', 'textview', 'button']) {
    assert.ok(!all(kind).some(({ props }) => props.text?.includes('OPENSSH PRIVATE KEY') ||
      props.accessibleName?.includes('OPENSSH PRIVATE KEY')), 'Private key exposed in the editor')
  }
  assert.ok(find('entry', 'Public key')?.props.text === fields.publicKey &&
    find('entry', 'Key fingerprint')?.props.text === result.fingerprint, 'SSH editor did not update')
  return result
}

function verify(expected, current) {
  assert.ok(expected.fingerprint === current.fingerprint && expected.privateDigest === current.privateDigest,
    'Unexpected change to saved SSH key')
}

export async function generateSsh(ui) {
  const { click, dispatch, find, clipboard } = ui
  const before = clipboard.length
  await click('Generate SSH key')
  const first = inspect(ui)
  await click('Generate SSH key')
  assert.ok(find('button', 'Replace SSH key') && !find('button', 'Save'))
  await click('Cancel')
  verify(first, inspect(ui))
  await click('Generate SSH key')
  await dispatch('button', 'Replace SSH key', 'keydown', { keyval: 0xff1b })
  verify(first, inspect(ui))
  await click('Generate SSH key')
  await click('Replace SSH key')
  const next = inspect(ui)
  assert.ok(first.fingerprint !== next.fingerprint && first.privateDigest !== next.privateDigest,
    'SSH replacement did not generate a new pair')
  assert.ok(clipboard.length === before, 'Unexpected clipboard write during SSH generation')
  return next
}

export function checkSsh(expected, item, ui) {
  verify(expected, identity(item?.fields))
  if (ui) verify(expected, inspect(ui))
}

export function checkSshCopies(expected, items, name, originalId) {
  const rows = items.filter(row => row.name === name)
  assert.ok(originalId && rows.length === 2 && rows[0].id !== rows[1].id &&
    rows.some(row => row.id === originalId), 'Expected the original SSH key and a new record')
  for (const row of rows) {
    assert.ok(row.id && !row.organizationId, 'Expected a personal SSH record')
    checkSsh(expected, row)
  }
  return rows.find(row => row.id !== originalId).id
}

// The focused --ssh runs use a fresh application, one generated key and
// an in-memory file picker. Both paths use the installed Angular forms.
export async function exerciseSshRestore({vault, click, enter, unlock, locked}, password, name, expected) {
  const server = !!vault.server()
  const originalId = vault.items().find(row => row.name === name)?.id
  assert.ok(originalId && !vault.exportCounts().excluded)
  const files = vault.storage
  const secret = 'ONLY_SYNTHETIC_ssh_backup'
  let exported, filename
  files.persistent = true
  files.exportFile = (id, contents) => {
    exported = contents
    filename = 'bitwarden-export-' + id + '.json'
    return filename
  }
  files.backupFiles = () => [filename]
  files.backup = file => { assert.ok(file === filename); return exported }
  await click('Favorites')
  await click('All items')
  await click('Export vault')
  await enter('Test password', password, 'password')
  await click('Verify password')
  await enter('File password', secret, 'password')
  await enter('Confirm file password', secret, 'password')
  await click('Export')
  assert.ok(sealedSsh(exported) && !exported.includes(name) && !exported.includes(secret) &&
    JSON.parse(exported).passwordProtected === true, 'Missing protected export')
  await click('Back to vault')
  await click('Import data')
  await click('Bitwarden encrypted JSON')
  await click('Continue import')
  await enter('Export password', secret, 'password')
  await click('Preview backup')
  const staged = vault.preview()?.items.find(row => row.name === name)
  assert.ok(staged?.id && staged.id !== originalId)
  const stagedId = staged.id
  checkSsh(expected, staged)
  await click(server ? 'Confirm server import' : 'Confirm restore')
  assert.ok(!vault.preview() && vault.screen() === 'list')
  const restoredId = checkSshCopies(expected, vault.items(), name, originalId)
  if (server) assert.ok(restoredId !== stagedId, 'Expected a server-assigned record ID')
  await click('Lock vault')
  locked()
  await unlock(password)
  assert.ok(checkSshCopies(expected, vault.items(), name, originalId) === restoredId)
  console.log('PASS protected SSH export, preview, distinct restored ID and key identity after unlock')
}
