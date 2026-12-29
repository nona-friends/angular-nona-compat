import assert from 'node:assert/strict'

export async function exerciseProfileLanguage(ui, alias, secret) {
  const vault = ui.client.instance
  const sealed = vault.storage.read(alias)
  const unchanged = () => assert.ok(vault.storage.read(alias) === sealed,
    'Changing the window language must leave the sealed local profile unchanged')
  const original = vault.prefs().pageSize
  await ui.click('Settings')
  await ui.click('General')
  await ui.select('Language', 'ru - русский')
  await ui.enter('Items per page', original === 1 ? '2' : '1', 'entry')
  const profile = vault.profile
  const save = profile.save
  let attempts = 0
  try {
    profile.save = async () => { attempts++; throw Error('Synthetic refusal') }
    await ui.click('Save settings')
    assert.ok(vault.alert() && attempts === 1)
    assert.equal(vault.prefs().pageSize, original)
    assert.equal(vault.language.locale(), 'en')
    assert.ok(ui.find('button', 'Save settings'))
    unchanged()
  } finally {
    profile.save = save
  }
  await ui.click('Cancel')
  await ui.click('Settings')
  await ui.click('General')
  await ui.select('Language', 'ru - русский')
  await ui.click('Security')
  assert.equal(ui.find('button', 'Configure PIN')?.props.enabled, false)
  await ui.click('Save settings')
  unchanged()
  await ui.click('Заблокировать хранилище')
  assert.ok(ui.find('text', 'Ваше хранилище заблокировано'))
  assert.ok(!ui.find('entry', 'Поиск в хранилище') && !vault.profile)
  assert.equal(vault.items().length, 0)
  await ui.unlock(secret)
  assert.ok(ui.find('entry', 'Поиск в хранилище'))
  await ui.click('Настройки')
  await ui.click('Основное')
  await ui.select('Язык', 'en - English')
  await ui.click('Сохранить настройки')
  unchanged()
  assert.ok(ui.find('button', 'Lock vault'))
  console.log('PASS locale retained across lock and unlock without writing the profile')
}
