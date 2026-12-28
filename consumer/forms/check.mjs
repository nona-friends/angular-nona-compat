import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { createTestGui } from '../../test-gui.mjs'

export async function checkForms(bundle) {
  const { gui, all, focused, close } = createTestGui()
  const log = []
  const sandbox = {
    console: { ...console, log: message => log.push(message) },
    process: { getBuiltinModule(name) { assert.equal(name, 'nona:gui'); return gui } },
    performance, setTimeout, clearTimeout, queueMicrotask, TextEncoder,
  }
  runInNewContext(bundle, sandbox)
  const app = await sandbox.formsReady
  assert.ok(app, 'Forms app did not bootstrap')
  const { instance: form } = app
  const settle = async () => {
    await app.app.whenStable()
    await app.applied()
  }
  const find = (kind, name) => {
    const matches = all(kind).filter(node => node.props.accessibleName === name)
    assert.equal(matches.length, 1, 'Expected one ' + kind + ' named ' + name)
    return matches[0]
  }
  const label = text => assert.ok(all('text').some(node => node.props.text === text), 'Missing ' + text)
  const heading = text => assert.equal(find('text', text).props.role, 'heading')
  const send = async (widget, event, payload = {}) => {
    widget.events.get(event)(payload)
    await settle()
  }
  const click = name => {
    const button = find('button', name)
    assert.ok(button.props.enabled, 'Disabled ' + name)
    return send(button, 'activate')
  }
  const titles = [], reviewers = [], notifications = []
  const subscriptions = [
    form.title.valueChanges.subscribe(value => titles.push(value)),
    form.reviewer.valueChanges.subscribe(value => reviewers.push(value)),
    form.notify.valueChanges.subscribe(value => notifications.push(value)),
  ]
  try {
    await settle()
    assert.deepEqual(log, ['ready'])
    for (const key of ['window', 'document', 'HTMLElement']) assert.equal(sandbox[key], undefined)
    const title = find('entry', 'Title')
    const reviewer = find('entry', 'Reviewer')
    const alias = find('entry', 'Alias')
    const notify = find('toggle', 'Notify')
    const save = find('button', 'Save')
    const edit = title.events.get('input')
    assert.ok(focused() === title)
    assert.equal(title.props.text, 'Draft')
    assert.equal(reviewer.props.text, 'Sam')
    assert.equal(alias.props.text, 'Guest')
    assert.equal(notify.props.checked, false)
    assert.equal(form.titleEdits, 0)
    assert.equal(form.aliasEdits, 0)
    assert.ok(form.details.valid && form.details.pristine && form.details.untouched)
    heading('Saved 0')
    label('Title VALID')
    label('Reviewer Sam untouched')
    label('Alias Guest')
    label('Notify off')

    form.title.setValue('Программа')
    await settle()
    assert.equal(title.props.text, 'Программа')
    assert.deepEqual(titles, ['Программа'])
    form.title.setValue('Draft', {emitEvent: false})
    await settle()
    assert.equal(title.props.text, 'Draft')
    assert.deepEqual(titles, ['Программа'])
    assert.equal(form.titleEdits, 0)
    assert.ok(form.title.pristine && form.title.untouched)
    await send(title, 'input', {text: 'Server'})
    assert.equal(form.details.value.title, 'Server')
    assert.ok(form.title.dirty && form.title.untouched)
    assert.deepEqual(titles, ['Программа', 'Server'])
    assert.equal(form.titleEdits, 1)
    await send(title, 'activate')
    heading('Saved 1 | Server | Sam | Guest | off')
    assert.equal(form.submissions, 1)

    reviewer.focus()
    await settle()
    assert.ok(form.title.touched && !form.reviewer.touched)
    await send(reviewer, 'input', {text: 'Mina'})
    assert.equal(reviewer.props.text, 'Mina')
    assert.equal(form.reviewer.value, 'Sam')
    assert.ok(form.reviewer.pristine && form.reviewer.untouched)
    assert.deepEqual(reviewers, [])
    label('Reviewer Sam untouched')
    await send(reviewer, 'blur')
    assert.deepEqual(reviewers, ['Mina'])
    assert.ok(form.reviewer.dirty && form.reviewer.touched)
    label('Reviewer Mina touched')

    alias.focus()
    await send(alias, 'input', {text: 'Pilot'})
    assert.equal(form.alias, 'Pilot')
    assert.equal(form.aliasEdits, 1)
    label('Alias Pilot')
    // GTK changes the toggle before notifying the renderer.
    notify.props.checked = true
    await send(notify, 'change', {checked: true})
    assert.deepEqual(notifications, [true])
    assert.equal(form.details.value.notify, true)
    label('Notify on')
    await click('Save')
    heading('Saved 2 | Server | Mina | Pilot | on')
    assert.equal(form.submissions, 2)

    await click('Set title')
    assert.equal(title.props.text, 'Preset')
    assert.deepEqual(titles, ['Программа', 'Server', 'Preset'])
    await click('Disable title')
    assert.ok(form.title.disabled && !title.props.enabled && !save.props.enabled)
    assert.ok(!Object.hasOwn(form.details.value, 'title'))
    label('Title DISABLED')
    await send(title, 'input', {text: 'Ignored'})
    assert.equal(title.props.text, 'Preset')
    assert.equal(form.title.value, 'Preset')
    await click('Enable title')
    assert.ok(form.title.enabled && title.props.enabled && save.props.enabled)
    assert.equal(form.details.value.title, 'Preset')
    label('Title VALID')
    await click('Reset')
    assert.equal(form.title.value, null)
    assert.equal(title.props.text, '')
    assert.ok(form.title.hasError('required') && form.details.invalid)
    assert.ok(form.details.untouched && form.details.pristine)
    assert.ok(form.reviewer.untouched && form.reviewer.pristine)
    assert.equal(reviewer.props.text, 'Sam')
    assert.equal(alias.props.text, 'Guest')
    assert.equal(notify.props.checked, false)
    assert.equal(save.props.enabled, false)
    assert.equal(form.titleEdits, 1)
    assert.equal(form.aliasEdits, 1)
    label('Title INVALID')
    label('Reviewer Sam untouched')
    label('Alias Guest')
    label('Notify off')
    await send(title, 'activate')
    assert.equal(form.submissions, 2)
    await send(title, 'input', {text: 'Сервер'})
    assert.ok(form.details.valid && save.props.enabled)
    assert.equal(form.titleEdits, 2)
    assert.ok(find('entry', 'Title') === title)
    await send(title, 'activate')
    heading('Saved 3 | Сервер | Sam | Guest | off')

    close()
    assert.ok(app.app.destroyed)
    for (const widget of [title, reviewer, alias, notify, save]) assert.ok(widget.disposed && !widget.events.size)
    edit({text: 'Late event'})
    assert.equal(form.title.value, 'Сервер')
    assert.equal(form.titleEdits, 2)
    assert.deepEqual(log, ['ready', 'closed'])
  } finally {
    for (const sub of subscriptions) sub.unsubscribe()
    if (!app.app.destroyed) close()
  }
  console.log('PASS installed NInput with NgModel, FormControl, FormGroup, blur, submit, reset and teardown')
}
