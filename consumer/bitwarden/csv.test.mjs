import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { createTestGui } from '../../test-gui.mjs'

const { gui, close } = createTestGui()
const bundle = await readFile(new URL('../../out/bitwarden/witness.js', import.meta.url), 'utf8')
let unexpectedLog = false
const markLog = () => { unexpectedLog = true }
const context = {
  testGui: gui, performance, queueMicrotask, setTimeout, clearTimeout,
  WebAssembly: undefined, TextEncoder, TextDecoder,
  crypto: { getRandomValues: array => globalThis.crypto.getRandomValues(array) },
  console: { log(message) { if (message !== 'closed') markLog() }, warn: markLog, error: markLog },
}
runInNewContext(bundle, context)
const app = await context.desktopReady
const prepare = context.prepareCsv
const current = Object.freeze([
  Object.freeze({ name: 'Работа', id: '63f7c19a-ead7-4c6a-af74-03883530ed90' }),
])
const marker = 'synthetic-only-cell'
const quoted = value => '"' + value.replaceAll('"', '""') + '"'
const row = cells => cells.map(quoted).join(',')
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i

// Test failures must not print a CSV document, cell contents or SDK object.
function reject(csv) {
  let message
  try { prepare(csv, current) } catch (error) { message = error.message }
  assert.ok(typeof message === 'string' && message.length > 0 && message.length < 100 &&
    !message.includes(marker), 'Invalid CSV must fail with a safe message')
}

try {
  assert.ok(app && typeof prepare === 'function', 'Missing CSV witness')
  const header = 'folder,favorite,type,name,notes,fields,reprompt,archivedDate,login_uri,login_username,login_password,login_totp'
  const archived = '2026-02-01T02:03:04.567Z'
  const notes = 'Line one\nВторая строка, "пример"'
  const csv = [
    '\uFEFF' + header,
    row(['/Работа\\Team', '1', 'Login', 'Inbox, "test"', notes, 'Ref: 12\nSecond: ', '1', archived,
      'https://one.invalid,two.invalid', 'пример@example.invalid', ' ' + marker + ', "test" ', '000123']),
    row(['Работа/Team', '', 'note', 'Блокнот', notes, '', '0', '', '', '', '', '']),
    row(['Работа', '0', 'login', '', '', '', '', '', '', '', '', '']),
    '',
  ].join('\r\n')
  const { items, folders } = prepare(csv, current)
  const [login, note, blank] = items
  assert.ok(items.length === 3 && folders.length === 1 && folders[0].name === 'Работа/Team')
  assert.ok(login.folderId === folders[0].id && note.folderId === login.folderId && blank.folderId === current[0].id)
  const ids = [folders[0].id, login.id, note.id, blank.id]
  assert.ok(ids.every(id => uuid.test(id)) && new Set(ids).size === ids.length)
  assert.ok(login.type === 1 && login.favorite && login.reprompt && login.archived && login.archivedDate === archived)
  assert.ok(login.name === 'Inbox, "test"' && login.notes === notes && note.notes === notes)
  assert.ok(login.fields.username === 'пример@example.invalid' && login.fields.totp === '000123')
  assert.ok(login.fields.password === ' ' + marker + ', "test" ', 'Preserve CSV cell text')
  assert.ok(login.fields.uri === 'https://one.invalid' && login.additionalUris.length === 1 &&
    login.additionalUris[0].uri === 'http://two.invalid')
  assert.ok(login.customFields.length === 2 && login.customFields[0].name === 'Ref' &&
    login.customFields[0].type === 0 && login.customFields[0].value === '12' &&
    login.customFields[1].value === '')
  assert.ok(note.type === 2 && !note.favorite && !note.reprompt && !note.archived && !note.deleted)
  assert.ok(blank.name === '--' && !blank.fields.uri && !blank.fields.password)

  const nested = prepare('name,type,folder\nExample,note,A/B/C\nExample 2,note,A/B', [])
  assert.ok(nested.folders.map(folder => folder.name).join('|') === 'A/B/C|A/B|A')
  assert.ok(nested.items[1].folderId === nested.folders[1].id)
  const legacy = prepare('name,username,password,uri,totp\nExample,001,002,three.invalid,003', [])
  assert.ok(!legacy.folders.length && legacy.items[0].folderId === null &&
    legacy.items[0].fields.username === '001' && legacy.items[0].fields.uri === 'http://three.invalid')
  assert.ok(prepare('name,type,notes\nNote,note,\n', []).items[0].notes === '')

  for (const bad of [
    '', '\r\n', 'name,type\n', 'name,type\n,', 'name,type\nExample,', 'name,type\nExample,card',
    'name,type\nExample', 'name,type\nExample,note,extra', 'name,type\n"unterminated,note',
    'name,type,name\nExample,login,other', 'name,type,username,login_username\nExample,login,1,2',
    'name,type,collections\nExample,note,group', 'name,type,unknown\nExample,note,',
    'name,type,__proto__\nExample,note,1', 'name,type,fields\nExample,note,broken',
    'name,type,reprompt\nExample,login,2', 'name,type,favorite\nExample,login,true',
    'name,type,archivedDate\nExample,login,2025-02-29T00:00:00.000Z',
    'name,type,login_uri\nExample,login,"one.invalid\ntwo.invalid"',
    'name,type,folder\nExample,login,A//B', 'name,type\nExample\0,note',
    'name,type,password\nExample,note,' + marker,
    'name,type,folder\nExample,note,' + 'Я'.repeat(513),
    'name,type,login_password\nExample,login,' + 'a'.repeat(1025),
    'name,type,' + marker + '\nExample,note,1',
    'name,type,folder\nFirst,login,New\n' + marker + ',invalid,Other',
    'name,type\n' + 'я'.repeat(524288) + ',note',
    'name,type\n' + 'Example,note\n'.repeat(1001),
  ]) reject(bad)
  assert.ok(current.length === 1 && current[0].name === 'Работа')
  assert.ok(app.instance.items().length === 0 && app.instance.folders().length === 0,
    'Preparation must not write to the vault')
} finally {
  close()
}
assert.ok(!unexpectedLog, 'CSV handling produced a console message')
console.log('PASS synthetic CSV login, note, multiline, folders, limits and atomic rejection')
