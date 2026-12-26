import assert from 'node:assert/strict'

// Enter and leave on the Login editor. This is the same offline AOT witness
// as the password tests, with no fetch, mail provider or browser globals.
export async function exerciseGeneratorAliases({click, input, find}) {
  const username = () => find('entry', 'Username').props.text
  const password = () => find('password', 'Password').props.text
  const generated = () => find('password', 'Generated username').props.text
  const originalPassword = password()
  const originalUsername = username()
  const open = async mode => {
    await click('Generate password')
    await click('Username')
    await click(mode)
  }
  const rejected = async (field, text) => {
    await input(field, text)
    assert.ok(!generated() && find('button', 'Use username').props.enabled === false)
  }

  await open('Plus addressed email')
  assert.ok(/^inbox\+[a-z0-9]{8}@example\.invalid$/.test(generated()))
  await click('Show username')
  assert.ok(find('entry', 'Generated username').props.text)
  await click('Regenerate')
  assert.ok(/^inbox\+[a-z0-9]{8}@example\.invalid$/.test(generated()))
  for (const invalid of ['', '@example.invalid', 'a@other.invalid', 'a@example.invalid.extra',
    'a@@example.invalid', 'a+@example.invalid', 'a..b@example.invalid', 'a'.repeat(56) + '@example.invalid']) {
    await rejected('Base email', invalid)
  }
  await input('Base email', 'a'.repeat(55) + '@example.invalid')
  assert.ok(generated().split('@')[0].length === 64)
  await click('Cancel')
  assert.ok(username() === originalUsername && password() === originalPassword)

  await open('Plus addressed email')
  await input('Base email', 'test.box+tag@example.invalid')
  const plus = generated()
  assert.ok(/^test\.box\+tag[a-z0-9]{8}@example\.invalid$/.test(plus))
  await click('Use username')
  assert.ok(username() === plus && password() === originalPassword)

  await open('Catch-all email')
  assert.ok(/^[a-z0-9]{8}@example\.invalid$/.test(generated()))
  await click('Website name')
  for (const invalid of ['', 'other.invalid', 'otherexample.invalid', 'https://shop.example.invalid',
    'shop.example.invalid/path', 'shop@other.example.invalid', '-shop.example.invalid']) {
    await rejected('Website host', invalid)
  }
  await input('Website host', 'Shop.Example.Invalid')
  assert.ok(generated() === 'shop.example.invalid@example.invalid')
  await click('Regenerate')
  assert.ok(generated() === 'shop.example.invalid@example.invalid')
  await click('Random')
  const catchall = generated()
  assert.ok(/^[a-z0-9]{8}@example\.invalid$/.test(catchall))
  await click('Use username')
  assert.ok(username() === catchall && password() === originalPassword)
  console.log('PASS local plus addressing, tag extension, synthetic catch-all names and editor isolation')
}
