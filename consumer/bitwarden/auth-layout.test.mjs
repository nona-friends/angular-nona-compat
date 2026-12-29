import assert from 'node:assert/strict'

export function authLayout({ all, find, vault, client, click }) {
  const fixed = 'Fixed test environment · 127.0.0.1'
  const check = (route, title, secondary = null, environment = false) => {
    assert.equal(vault.authPage()?.route, route)
    const headings = all('text').filter(node => node.props.role === 'heading' && node.props.fontSize === 26)
    assert.equal(headings.length, 1)
    assert.equal(headings[0].props.accessibleName, title)
    for (const label of ['Already registered? Sign in', 'Create test account']) {
      assert.equal(!!find('button', label), secondary === label)
    }
    assert.equal(all('text').some(node => node.props.text === fixed), environment)
    assert.equal(all('text').some(node => node.props.text === 'Accessing 127.0.0.1'), route === 'lock')
    assert.ok(!find('button', 'Sync now'))
  }
  // Seed a synthetic recent local alias, as in the ticket expiry test.
  const header = async (route, title, secondary, environment) => {
    check(route, title, secondary, environment)
    const controls = all('password')
    vault.recent.set(['other-test'])
    await client.applied()
    await click('Switch account')
    assert.ok(find('button', 'Switch to other-test'))
    assert.ok(controls.every(node => node.disposed))
    assert.ok(!all('password').length && !find('button', 'Switch account'))
    await click('Cancel')
    check(route, title, secondary, environment)
    assert.ok(all('password').every(node => !node.props.text))
    vault.recent.set([])
    await client.applied()
    assert.ok(!find('button', 'Switch account'))
  }
  return { check, header }
}
