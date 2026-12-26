import assert from 'node:assert/strict'

export async function exerciseSwitcher(ui, originalAlias, originalPassword, itemName) {
  const client = ui.client.instance
  const five = ['constructor', '__proto__', 'a', 'b', 'c']
  const snapshot = ui.profileMenu(five, 'a', false)
  assert.equal(snapshot.canAddAccount, false)
  assert.equal(snapshot.active.status, 1)
  assert.deepEqual(Array.from(snapshot.inactive, entry => entry.id), ['constructor', '__proto__', 'b', 'c'])
  assert.ok(ui.profileMenu(five.slice(0, 4), '', false).canAddAccount)

  const previous = client.profile
  const enroll = async (password, pin) => {
    await ui.click('Settings')
    await ui.click('Configure PIN')
    await ui.verify(password)
    await ui.enter('New test PIN', pin)
    await ui.click('Set PIN')
    assert.equal(client.pinRemaining(), 5)
  }
  const firstPin = 'test-one'
  const otherPin = 'test-two'
  const other = 'second-test'
  // Fixed outputs from Desktop's ID-based color and contrast rules for
  // team-test and second-test. The second color exercises the 135 threshold.
  const badges = new Map([
    ['team-test', ['TE', '#0216c6', '#FFFFFF']],
    [other, ['SE', '#4bca11', '#000000']],
  ])
  const checkAvatars = (...aliases) => {
    const text = ui.all('text')
    const avatars = text.filter(node => node.props.radius === 20)
    assert.equal(avatars.length, aliases.length)
    for (const [index, alias] of aliases.entries()) {
      const [initials, background, color] = badges.get(alias)
      const props = avatars[index].props
      assert.ok(props.text === initials && props.background === background && props.color === color,
        'Unexpected Desktop initials, background or foreground')
      assert.ok(props.width === 40 && props.height === 40 && props.padding === 8 &&
        props.fontSize === 16 && props.lineHeight === 20 && props.textAlign === 'center')
      assert.ok(text.some(node => node.props.text.startsWith(alias + ' · ')), 'Missing profile status')
    }
    assert.ok(text.every(node => !node.props.text.includes('@example.invalid') &&
      !node.props.text.includes(itemName)), 'Unexpected profile data in the account menu')
    return avatars
  }
  const originalFile = client.storage.read(originalAlias)
  await ui.enter('Search vault', itemName, 'entry')
  await ui.click('Switch account')
  const [initial] = checkAvatars(originalAlias)
  assert.equal(client.switchMenu().active.id, originalAlias)
  assert.equal(client.switchMenu().active.status, 2)
  assert.ok(!ui.find('button', 'Switch to ' + originalAlias))
  ui.shortcut(110, 4)
  await ui.client.applied()
  assert.equal(client.screen(), 'list')
  await ui.click('Cancel')
  assert.ok(initial.disposed && !initial.events.size)
  assert.equal(client.query(), itemName)

  await ui.click('Switch account')
  await ui.click('Add account')
  assert.ok(previous.disposed && !client.profile && !client.items().length && !client.query())
  const temporary = 'second synthetic profile 21'
  await ui.enter('Profile alias', other, 'entry')
  await ui.enter('Test password', temporary)
  await ui.enter('Confirm test password', temporary)
  await ui.click('Create profile')
  assert.equal(client.alias(), other)
  assert.ok(client.items().length && !client.items().some(item => item.name === itemName))
  const otherFile = client.storage.read(other)
  assert.ok(otherFile && otherFile !== originalFile)
  await enroll(temporary, otherPin)
  await ui.click('Switch account')
  checkAvatars(other, originalAlias)
  assert.equal(client.switchMenu().inactive[0].status, 1)
  await ui.click('Switch to ' + originalAlias)
  ui.locked()
  assert.equal(client.alias(), originalAlias)
  await ui.unlock(temporary)
  ui.locked()
  await ui.enter('Test password', 'unused test password')
  await ui.click('Switch account')
  checkAvatars(originalAlias, other)
  assert.equal(client.switchMenu().active.status, 1)
  await ui.click('Switch to ' + other)
  assert.ok(ui.find('password', 'Test PIN'))
  await ui.click('Use password')
  ui.locked()
  assert.equal(client.alias(), other)
  await ui.click('Switch account')
  await ui.click('Switch to ' + originalAlias)
  ui.locked()
  await ui.unlock(originalPassword)
  assert.ok(client.items().some(item => item.name === itemName))
  await enroll(originalPassword, firstPin)
  await ui.click('Lock vault')
  await ui.enter('Test PIN', otherPin)
  assert.equal(client.pinRemaining(), 4)
  await ui.click('Switch account')
  await ui.click('Switch to ' + other)
  assert.equal(client.pinRemaining(), 5)
  await ui.enter('Test PIN', otherPin)
  assert.ok(client.profile && !client.items().some(item => item.name === itemName))
  await ui.click('Switch account')
  await ui.click('Switch to ' + originalAlias)
  assert.equal(client.pinRemaining(), 4)
  await ui.enter('Test PIN', firstPin)
  assert.ok(client.items().some(item => item.name === itemName))
  await ui.click('Switch account')
  const [, forgotten] = checkAvatars(originalAlias, other)
  await ui.click('Forget ' + other)
  checkAvatars(originalAlias)
  assert.ok(forgotten.disposed && !forgotten.events.size)
  assert.ok(!ui.find('button', 'Switch to ' + other))
  assert.equal(client.switchMenu().inactive.length, 0)
  assert.ok(!client.pins.has(other) && client.pins.has(originalAlias))
  assert.ok(client.storage.read(other) === otherFile && client.storage.read(originalAlias) === originalFile)
  await ui.click('Cancel')
  await ui.click('Settings')
  await ui.click('Disable PIN')
  await ui.verify(originalPassword)
  assert.ok(!client.pins.size)
  console.log('PASS native Desktop initials and contrast across account switch, lock and forget')
  console.log('PASS independent PIN attempts per profile and selective removal on forget')
  console.log('PASS account limit, add, switch, password clearing, profile isolation and forget without deletion')
}
