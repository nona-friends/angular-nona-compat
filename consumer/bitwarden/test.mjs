import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { createTestGui } from '../../test-gui.mjs'

const { gui, all, close } = createTestGui()
let randomAvailable = true
const context = {
  testGui: gui, performance, queueMicrotask, setTimeout, clearTimeout,
  console: { log(line) { assert.equal(line, 'closed') }, error() { throw Error('Angular error') } },
  process: { getBuiltinModule(name) {
    assert.equal(name, 'node:crypto')
    if (!randomAvailable) throw Error('No random source')
    return process.getBuiltinModule(name)
  } },
}
const witness = await readFile(new URL('../../out/bitwarden/witness.js', import.meta.url), 'utf8')
runInNewContext(witness, context)
const client = await context.desktopReady
assert.ok(client)
const buttons = name => all('button').filter(widget => widget.props.text === name)
const find = (kind, name) => {
  const widget = all(kind).find(widget => widget.props.accessibleName === name)
  assert.ok(widget, 'Missing ' + kind + ' ' + name)
  return widget
}
const hasText = text => all('text').some(widget => widget.props.text.trim() === text)
const dispatch = async (widget, event, value) => {
  assert.notEqual(widget.props.enabled, false)
  widget.events.get(event)(value)
  await client.applied()
}
const click = async (name, index = 0) => {
  const widget = buttons(name)[index]
  assert.ok(widget, 'Missing button ' + name)
  await dispatch(widget, 'activate', {})
}
const input = (name, text, kind = 'entry') => dispatch(find(kind, name), 'input', {text})
const select = (name, label) => {
  const dropdown = find('dropdown', name)
  const option = dropdown.props.items.find(item => item.label === label)
  assert.ok(option, label)
  return dispatch(dropdown, 'change', {selectedId: option.id})
}
try {
  await click('Start sample session')
  assert.ok(hasText('All items · 6 items'))
  const search = find('entry', 'Search vault')
  const mail = buttons('Mail')[0]
  await click('A to Z')
  assert.equal(find('entry', 'Search vault'), search)
  assert.ok(buttons('Mail')[0] === mail)
  await click('Z to A')
  await input('Search vault', 'кален')
  assert.equal(buttons('Календарь').length, 1)
  await input('Search vault', 'unlisted')
  assert.ok(hasText('No matching items.'))
  await click('Clear search')
  await click('Next')
  assert.ok(hasText('Page 2 of 2'))
  await click('Previous')
  await click('Favorites')
  assert.ok(hasText('Favorites · 1 item'))
  await click('Mail')
  assert.ok(find('password', 'Password'))
  await input('Name', 'Cancelled edit')
  await click('Cancel')
  assert.equal(buttons('Mail').length, 1)
  await click('Mail')
  await click('Generate password')
  const generated = () => find('password', 'Generated password').props.text
  assert.ok(generated().length === 20 && !/[IOl01]/.test(generated()))
  for (const rule of [/[A-Z]/, /[a-z]/, /[2-9]/, /[!@#$%^&*]/]) assert.ok(rule.test(generated()))
  await click('Show password')
  assert.ok(find('entry', 'Generated password'))
  await click('Hide password')
  await input('Length', '4')
  assert.equal(buttons('Use password')[0].props.enabled, false)
  await input('Length', '24')
  randomAvailable = false
  await click('Regenerate')
  assert.equal(buttons('Use password')[0].props.enabled, false)
  assert.ok(!generated())
  randomAvailable = true
  await click('Regenerate')
  assert.ok(generated().length === 24)
  await click('Use password')
  assert.ok(find('password', 'Password').props.text.length === 24)
  await click('Save')
  await click('Mail')
  assert.ok(find('password', 'Password').props.text.length === 24)
  await click('Cancel')
  await click('Archive item')
  await click('Archive')
  assert.ok(buttons('Mail').length)
  await click('Unarchive')
  await click('All items')
  await click('Folders')
  await input('Folder name', 'Travel')
  await click('Add folder')
  assert.ok(hasText('Travel'))
  await click('Back to vault')
  await select('Filter by folder', 'Travel')
  assert.ok(hasText('No matching items.'))
  await click('New item')
  await click('Secure note')
  assert.equal(buttons('Save')[0].props.enabled, false)
  await input('Name', 'Test native note')
  await click('Show notes')
  await input('Notes', 'Synthetic note', 'textview')
  await click('Save')
  await select('Filter by folder', 'Travel')
  await click('Test native note')
  await click('Show notes')
  assert.ok(find('textview', 'Notes').props.text === 'Synthetic note')
  await click('Cancel')
  await click('Move to trash')
  await click('Confirm trash')
  await click('Trash')
  assert.ok(hasText('Test native note'))
  await click('Restore')
  await click('All items')
  await input('Search vault', 'Test native note')
  await click('Move to trash')
  await click('Confirm trash')
  await click('Trash')
  await click('Delete forever')
  await click('Confirm deletion')
  assert.ok(hasText('No matching items.'))
  await click('All items')
  await click('Settings')
  await input('Search settings', 'LoCK minutes')
  assert.equal(all('entry').length, 2)
  await click('Clear search')
  await input('Items per page', '0')
  assert.equal(buttons('Save settings')[0].props.enabled, false)
  await input('Items per page', '3')
  await click('Save settings')
  assert.ok(hasText('Page 1 of 2'))
  const types = ['Login', 'Secure note', 'Card', 'Identity', 'SSH key', 'Bank account', 'Driver’s license', 'Passport']
  for (const type of types) {
    await click('New item')
    await click(type)
    const name = 'Record ' + types.indexOf(type)
    await input('Name', name)
    if (type === 'Card') {
      await input('Brand', 'Amex')
      await input('Card number', '123456789012345', 'password')
      assert.ok(!hasText('1234 567890 12345'))
      await click('Show card number')
      assert.ok(hasText('1234 567890 12345'))
    }
    await click('Save')
    await select('Filter by type', type)
    await input('Search vault', name)
    assert.equal(buttons(name).length, 1)
  }
  await click('End session')
  await click('Start sample session')
  assert.ok(hasText('All items · 6 items'))
  assert.equal(all('password').length, 0)
  for (const name of ['window','document','Element']) assert.equal(context[name], undefined)
} finally {
  close()
}
assert.ok(client.app.destroyed)
console.log('PASS Angular AOT vault, filters, folders, archive, trash, eight editors, generator, settings, close')
