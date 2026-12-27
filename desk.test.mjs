import assert from 'node:assert/strict'
import { createTestGui } from './test-gui.mjs'
const major = process.argv[2] || '18'
const { openDesk, openNativeDesk } = await import('./out/' + major + '/desk.mjs')
const mock = process.argv[3] === 'scene' ? createTestGui() : null
const native = mock ? await openNativeDesk(mock.gui) : null
const { host, renderer, app, destroy } = native
  ? { host: native.renderer.host, renderer: native.renderer, app: native.app, destroy: native.close }
  : await openDesk()
const walk = n => [n, ...n.children.flatMap(walk)]
const all = name => walk(host).filter(n => n.name === name)
const content = n => walk(n).filter(c => c.kind === 'text').map(c => c.value).join('').trim()
const texts = () => mock ? mock.all('text').map(n => n.props.text.trim()) : all('p').map(content)
const values = () => mock ? mock.all('entry').map(n => n.props.text) : all('input').map(n => n.properties.get('value'))
async function click(label) {
  if (mock) {
    const button = mock.all('button').find(n => n.props.text.trim() === label)
    assert.ok(button?.props.enabled, label)
    button.events.get('activate')({})
    await native.applied()
    return
  }
  const button = all('button').find(b => content(b) === label)
  assert.ok(button && !button.properties.get('disabled'), label)
  assert.equal(renderer.emit(button, 'click'), 1)
  await app.whenStable()
}
async function fill(index, value) {
  if (mock) {
    const field = mock.all('entry')[index]
    field.props.text = value
    field.events.get('input')({text: value})
    await native.applied()
    return
  }
  const field = all('input')[index]
  field.properties.set('value', value)
  assert.equal(renderer.emit(field, 'input', { target: { value } }), 1)
  await app.whenStable()
}
function close() {
  const controls = walk(host)
  if (mock) mock.close()
  else destroy()
  assert.ok(controls.every(n => n.listeners.size === 0))
}

const controls = () => mock ? [...mock.all('button'), ...mock.all('entry')] : walk(host).filter(n => n.listeners.size)
const released = n => mock ? n.events.size === 0 : n.listeners.size === 0
const see = expected => assert.ok(texts().includes(expected), expected + ' missing in ' + texts())
const records = () => texts().filter(s => /^#\d+ · /.test(s))
see('Заявок: 250 · 1/50')
if (mock) {
  mock.shortcut()
  await native.applied()
  assert.deepEqual(records().map(r => r.split(' ')[0]), ['#250','#249','#248','#247','#246'])
  mock.shortcut()
  await native.applied()
}
assert.equal(new Set(records()).size, 5)
await click('Далее')
see('Заявок: 250 · 2/50')
await fill(0, ' ПЕЧАТЬ 250 ')
see('Заявок: 1 · 1/1')
see('#250 · Печать 250 · Закрыта · Срочный')
await fill(0, 'нет совпадений')
see('Ничего не найдено')
await fill(0, '')
await Promise.all([fill(0, 'Доступ'), fill(0, 'Печать 250')])
see('Заявок: 1 · 1/1')
await fill(0, '')
await click('Открытые')
see('Заявок: 125 · 1/25')
assert.deepEqual(records().map(r => r.split(' ')[0]), ['#1','#3','#5','#7','#9'])
for (let i = 1; i < 25; i++) await click('Далее')
see('Заявок: 125 · 25/25')
await click('Все')
await click('№1')
if (mock) mock.all('entry')[1].focus()
await fill(1, 'Черновик')
if (mock) {
  // Angular's ErrorHandler reports listener exceptions without rethrowing them.
  const errors = []
  const original = console.error
  try {
    console.error = (...args) => errors.push(args)
    mock.all('entry')[1].events.get('blur')({})
    await native.applied()
  } finally {
    console.error = original
  }
  assert.deepEqual(errors, [])
  assert.equal(native.instance.store.draft().title, 'Черновик')
}
await click('Порядок')
assert.deepEqual(records().map(r => r.split(' ')[0]), ['#250','#249','#248','#247','#246'])
assert.equal(values()[1], 'Черновик')
see('Редактор №1')
await click('Отмена')
assert.equal(values().length, 1)
await click('Порядок')
see('#1 · Доступ 1 · Открыта · Срочный')
await click('№1')
await fill(1, '   ')
await click('Сохранить')
see('Введите название')
await Promise.all([fill(1, 'Печать 2'), click('Статус')])
assert.equal(values()[1], 'Печать 2')
assert.ok(!texts().includes('Введите название'), 'editing must clear stale validation')
await Promise.all([click('Приоритет'), click('Приоритет'), click('Приоритет')])
await click('Сохранить')
see('#1 · Печать 2 · Закрыта · Обычный')
await fill(0, 'Печать 2')
assert.ok(records().some(s => s.startsWith('#2 · ')))
assert.ok(records().some(s => s.startsWith('#1 · ')))
await fill(0, '')
await click('Вернуть')
see('#1 · Доступ 1 · Открыта · Срочный')
await click('Создать')
await fill(1, 'Проверка связи')
await Promise.all([click('Сохранить'), click('Сохранить')])
see('Заявок: 251 · 1/51')
see('История: №251')
await fill(0, 'связи')
see('#251 · Проверка связи · Открыта · Обычный')
await click('Вернуть')
see('Ничего не найдено')
await fill(0, '')
const baseline = controls().length
for (let i = 0; i < 100; i++) {
  const before = controls()
  await click('№1')
  const editor = controls().filter(n => !before.includes(n))
  assert.ok(editor.length >= 5)
  await click('Отмена')
  assert.ok(editor.every(released))
  assert.equal(controls().length, baseline)
}
see('Заявок: 250 · 1/50')
await click('№1')
const pending = fill(1, 'closing')
close()
await pending
console.log('PASS desk: 250 records, filters, paging, validation, sorting, save, undo, 100 editor cycles')
