import assert from 'node:assert/strict'

export function createTestGui() {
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
    addShortcut(key, modifiers, callback) {
      this.shortcut = callback
      return () => { this.shortcut = null }
    }
    dispose() { this.disposed = true }
  }
  const walk = node => [node, ...node.children.flatMap(walk)]
  const all = kind => walk(window.root).filter(node => node.kind === kind)
  return {
    gui: {Element, Window},
    all,
    shortcut: () => window.shortcut(),
    close() {
      window.options.onEvent({type:'close'})
      assert.equal(window.disposed, true)
      assert.equal(subscriptions, 0)
    }
  }
}
