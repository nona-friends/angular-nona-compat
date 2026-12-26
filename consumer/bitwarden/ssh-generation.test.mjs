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
