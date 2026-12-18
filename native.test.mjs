import assert from 'node:assert/strict'
const major = process.argv[2] || '18'
const { openNative } = await import('./out/' + major + '/native.mjs')
let window
let subscriptions = 0
class Element {
  constructor(kind, props, children) {
    this.kind = kind
    this.props = {...props}
    this.children = children
    this.events = new Map()
  }
  update(props) { Object.assign(this.props, props) }
  setChildren(children) { this.children = children }
  on(event, handler) {
    assert.ok(!this.events.has(event))
    this.events.set(event, handler)
    subscriptions++
    return () => { assert.ok(this.events.delete(event)); subscriptions-- }
  }
  dispose() { this.disposed = true }
}
class Window {
  constructor(options) { this.options = options; window = this }
  setRoot(root) { this.root = root; return this }
  open() {}
  dispose() { this.disposed = true }
}
const app = await openNative({Element, Window})
const walk = node => [node, ...node.children.flatMap(walk)]
const all = kind => walk(window.root).filter(node => node.kind === kind)
const labels = () => all('text').map(node => node.props.text)
const field = all('entry')[0]
const add = all('button').find(node => node.props.text === 'Добавить')
for (let i = 1; i <= 10; i++) {
  add.events.get('activate')({})
  await app.applied()
  assert.ok(labels().includes('Количество: ' + i))
}
const generator = all('text').find(node => node.props.text === 'Генератор')
const server = all('text').find(node => node.props.text === 'Сервер')
field.events.get('input')({text:'ген'})
await app.applied()
assert.ok(!labels().includes('Сервер'))
assert.ok(server.disposed)
assert.ok(labels().includes('Генератор'))
field.events.get('input')({text:''})
await app.applied()
all('button').find(node => node.props.text === 'Порядок').events.get('activate')({})
await app.applied()
assert.equal(all('text')[1], generator)
assert.equal(all('entry')[0], field)
window.options.onEvent({type:'close'})
assert.equal(subscriptions, 0)
assert.equal(window.disposed, true)
assert.equal(app.app.destroyed, true)
console.log('PASS native scene logical controls, 10 clicks, filter, reorder, close')
