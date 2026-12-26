import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { createTestGui } from '../../test-gui.mjs'

const { gui, all, close } = createTestGui()
const context = {
  testGui: gui, performance, queueMicrotask, setTimeout, clearTimeout, WebAssembly: undefined,
  TextEncoder, TextDecoder, crypto: { getRandomValues: array => globalThis.crypto.getRandomValues(array) },
  console: { log(line) { assert.equal(line, 'closed') }, error() { throw Error('Unexpected error log') } },
}
const bundle = await readFile(new URL('../../out/bitwarden/witness.js', import.meta.url), 'utf8')
runInNewContext(bundle, context)
const client = await context.desktopReady
const vault = client.instance
const find = (kind, name) => all(kind).find(widget => widget.props.accessibleName === name)
const hasText = text => all('text').some(widget => widget.props.text.trim() === text)
async function dispatch(widget, event, payload) {
  assert.ok(widget)
  assert.notEqual(widget.props.enabled, false)
  widget.events.get(event)(payload)
  await client.applied()
}
const click = name => dispatch(find('button', name), 'activate', {})
try {
  await click('Start sample session')
  const search = async (text, ...names) => {
    const input = find('entry', 'Search vault')
    await dispatch(input, 'input', { text })
    assert.equal(find('entry', 'Search vault'), input, 'Search widget was replaced')
    assert.equal(vault.results().length, names.length, 'Unexpected match count')
    for (const name of names) assert.ok(find('button', name), 'Missing result ' + name)
    if (!names.length) assert.equal(find('button', 'Bulk actions').props.enabled, false)
  }
  await search('КАЛЕН', 'Календарь')
  await search('exa BoArD dev', 'Project board')
  await search('>name:кален*', 'Календарь')
  await search('>mail project', 'Mail', 'Project board')
  await search('>+name:project +login.username:dev*', 'Project board')
  await search('>+login.username:*example.invalid -name:mail', 'Project board')
  await search('>login.uris:mail.example.invalid', 'Mail')
  await search('>subtitle:other', 'Example card')
  await search('>type:login folder:work -favorite:true', 'Project board', 'Календарь')
  await search('>folder:personal favorite:true', 'Mail')
  await search('>folder:none type:securenote', 'Travel checklist')
  await search('>type:login name:board', 'Project board')
  const type = find('dropdown', 'Filter by type')
  const card = type.props.items.find(item => item.label === 'Card')
  await dispatch(type, 'change', { selectedId: card.id })
  assert.equal(vault.results().length, 0)
  await click('Favorites')
  await search('>folder:work')
  await click('All items')

  // Seed only the disposable session. Every query still travels through the
  // compiled Angular binding and waits for its actual renderer frame.
  const protect = item => ({
    ...item, reprompt: true, notes: 'unlistednote',
    fields: { username: 'unlisteduser', uri: 'https://unlistedhost.invalid' },
    customFields: [{ type: 0, name: 'unlistedfield', value: 'unlistedvalue' }],
  })
  vault.items.update(items => items.map(item => {
    if (item.name === 'Календарь') return protect(item)
    if (item.name === 'Example card') return { ...item, fields: { ...item.fields, number: '99112233' } }
    if (item.name !== 'Mail') return item
    return {
      ...item, name: 'Étage Ёж', id: 'aaaabbbb-0000-4000-8000-000000000000',
      fields: { ...item.fields, password: 'passwordmarker', totp: 'totpmarker' },
      additionalUris: [
        { uri: 'https://user:credentialmarker@secondary.invalid:8443/endpoint?token=querymarker#fragmentmarker' },
        { uri: 'regexmarker.invalid', match: 4 },
      ],
      passwordHistory: [{ password: 'oldmarker', lastUsedDate: '2026-01-01T00:00:00Z' }],
      customFields: [
        { type: 0, name: 'Бюро', value: 'Café Парк' },
        { type: 1, name: 'Hidden', value: 'hiddenmarker' },
        { type: 3, name: 'Linked', value: 'linkedmarker' },
      ],
    }
  }))
  const name = 'Étage Ёж'
  await search('кален', 'Календарь')
  const protection = all('text').find(widget => widget.props.text === 'Protected · Login')
  assert.ok(protection && protection.parent.kind === 'column')
  assert.ok(all('text').every(widget => !widget.props.text.includes('unlisteduser')))
  await search('>name:mail')
  await search('etage еж', name)
  await search('>name:еж', name)
  await search('AAAABBBB', name)
  await search('>shortid:aaaabbbb', name)
  await search('secondary', name)
  await search('>login.uris:secondary.invalid', name)
  await search('>login.uris:8443', name)
  await search('>login.uris:*endpoint', name)
  await search('>login.uris:*marker*')
  await search('headphones')
  await search('>headphones')
  await search('>notes:headphones', 'Travel checklist')
  await search('>fields:бюро', name)
  await search('>fields:cafe\\ парк', name)
  await search('>fields_joined:парк', name)
  await search('>парк')
  await search('>fields:*marker*')
  await search('>fields_joined:*marker*')
  await search('>name:календарь', 'Календарь')
  await search('unlisted')
  await search('>notes:unlistednote fields:unlistedvalue login.username:unlisteduser')
  vault.folders.update(folders => folders.map(folder =>
    folder.name === 'Work' ? { ...folder, name: 'Мои проекты' } : folder))
  await search('>folder:work')
  await search('>folder:мои\\ проекты', 'Project board')
  for (const marker of ['passwordmarker', 'oldmarker', 'totpmarker', 'hiddenmarker', 'linkedmarker',
    'querymarker', 'fragmentmarker', 'credentialmarker', 'regexmarker', '99112233', '2233']) {
    await search(marker)
    await search('>' + marker)
  }

  await search('>login.password:privatequery')
  const error = 'Invalid field or search syntax. Try >name:mail or >type:login.'
  assert.ok(hasText(error))
  assert.ok(!all('text').some(widget => widget.props.text.includes('privatequery')))
  await search('>name:')
  assert.ok(hasText(error))
  await search('>name:*')
  assert.ok(hasText('Use * only at the edges of a term with at least two characters.'))
  await search('>name:*ab* cd* *ef*')
  assert.ok(hasText('Use at most four wildcards.'))
  await search('>name:mail~8')
  assert.ok(hasText('Fuzzy searches, boosts and quotes are unsupported. Escape spaces with a backslash.'))
  await search('>favorite:maybe')
  assert.ok(hasText('Use favorite:true or favorite:false.'))
  await search('>type:unknown')
  assert.ok(hasText('Unknown item type. Try type:login or type:securenote.'))
  await search('>' + 'mail '.repeat(13))
  assert.ok(hasText('Use between 1 and 12 search terms.'))
  vault.items.update(items => items.map(item =>
    item.name === 'Travel checklist' ? { ...item, notes: 'x'.repeat(1025) } : item))
  await search('>notes:xx*')
  assert.ok(hasText('Selected fields exceed the local index limits. Try a basic search.'))
  await search('>name:travel', 'Travel checklist')
  await search('x'.repeat(257))
  assert.ok(hasText('Search is limited to 256 characters.'))
  await click('Clear search')
  assert.equal(vault.results().length, 6)
  assert.ok(!hasText('Search is limited to 256 characters.'))
  await click('End session')
  await click('Start sample session')
  await search('>name:mail', 'Mail')
  await search('>name:etage')
} finally {
  close()
}
assert.ok(client.app.destroyed)
console.log('PASS AOT vault search with Lunr, Cyrillic, filters, protected fields, invalid queries and session reset')
