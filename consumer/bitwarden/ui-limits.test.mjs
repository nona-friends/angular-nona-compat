import assert from 'node:assert/strict'

// Use boolean assertions across VM realms and never print field contents.
export function exerciseUiLimits({ assertItemsFit, assertSendsFit, validFolderName, printableEntry }) {
  const marker = 'synthetic-only'
  const entry = '😀'.repeat(1024)
  const overflow = marker + entry
  const multiline = '😀'.repeat(32767) + '\n'
  const tooLong = multiline + marker
  const folder = 'я'.repeat(512)
  const item = Object.freeze({
    name: entry, notes: multiline, fields: { username: '', password: entry, uri: entry },
    additionalUris: [{ uri: entry }], customFields: [{ type: 1, name: entry, value: entry }],
    passwordHistory: [{ password: entry, lastUsedDate: '2026-01-01T00:00:00.000Z' }],
  })
  const send = Object.freeze({ name: entry, notes: multiline, text: { hidden: true, text: multiline } })
  function reject(run, label) {
    let message
    try { run() } catch (error) { message = error?.message }
    assert.ok(message === 'Text cannot be displayed in the native editor.', 'Expected safe refusal for ' + label)
  }

  assert.ok(printableEntry('') && printableEntry(entry) && printableEntry('я'.repeat(1024)))
  assert.ok(!printableEntry(entry + 'a') && !printableEntry('x'.repeat(1025)))
  assert.ok(printableEntry('e\u0301'.repeat(512)) && !printableEntry('e\u0301'.repeat(513)))
  assert.ok(validFolderName('a'.repeat(1024)) && !validFolderName('a'.repeat(1025)))
  assert.ok(validFolderName(folder) && !validFolderName(folder + 'a'))
  assert.ok(validFolderName('😀'.repeat(256)) && !validFolderName('😀'.repeat(257)))
  assert.ok(!validFolderName('') && !validFolderName('  '))
  for (const separator of ['\u001e', '\u001f']) {
    assert.ok(!validFolderName(marker + separator) && printableEntry(marker + separator))
  }
  for (const bad of ['\0', '\ud800', '\udfff']) {
    assert.ok(!printableEntry(marker + bad) && !validFolderName(marker + bad))
    reject(() => assertItemsFit([{ ...item, notes: marker + bad }], []), 'invalid multiline text')
    reject(() => assertSendsFit([{ ...send, text: { text: bad + marker } }]), 'invalid Send text')
  }

  // The collection itself has no UI length limit. Pagination is independent.
  assertItemsFit([item, { name: marker, notes: '', fields: { privateKey: multiline, publicKey: entry } }],
    Array.from({ length: 1100 }, (_, index) => ({ name: 'Group ' + index })))
  assertItemsFit([], [{ name: folder }])
  assertSendsFit([send, { name: marker }, { name: marker, notes: '', text: { text: '' } }])
  reject(() => assertItemsFit([], [{ name: folder + 'x' }]), 'folder byte limit')
  reject(() => assertItemsFit([], [{ name: marker + '\u001e' }]), 'folder delimiter')
  for (const patch of [
    { name: overflow }, { notes: multiline + 'x' }, { fields: { privateKey: tooLong } },
    { fields: { username: overflow } }, { fields: { password: overflow } }, { fields: { uri: overflow } },
    { fields: { publicKey: overflow } }, { fields: { keyFingerprint: overflow } },
    { additionalUris: [{ uri: '' }, { uri: overflow }] },
    { customFields: [{ type: 0, name: overflow, value: '' }] },
    { customFields: [{ type: 1, name: marker, value: overflow }] },
    { passwordHistory: [{ password: overflow }] },
  ]) reject(() => assertItemsFit([item, { ...item, ...patch }], []), 'vault field')
  for (const patch of [
    { name: overflow }, { notes: tooLong }, { text: { hidden: true, text: multiline + 'x' } },
  ]) reject(() => assertSendsFit([send, { ...send, ...patch }]), 'Send field')
}
