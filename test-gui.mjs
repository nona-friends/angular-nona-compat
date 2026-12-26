import assert from 'node:assert/strict'

export function createTestGui() {
  let window
  let subscriptions = 0
  class Element {
    constructor(kind, props, children) {
      this.kind = kind
      this.props = {...props}
      this.children = []
      this.setChildren(children)
      this.events = new Map()
    }
    update(props) {
      assert.ok(!this.disposed, 'Cannot update a disposed widget')
      Object.assign(this.props, props)
    }
    attach(owner) {
      assert.ok(!this.disposed, 'Cannot attach a disposed widget')
      assert.ok(!this.owner || this.owner === owner, 'Widget belongs to a different window')
      this.owner = owner
      for (const child of this.children) child.attach(owner)
    }
    setChildren(children) {
      assert.ok(!this.disposed, 'Cannot change children of a disposed widget')
      for (const child of children) {
        assert.ok(!child.parent || child.parent === this, 'Widget is already attached')
        child.attach(this.owner)
      }
      for (const child of this.children) child.parent = null
      this.children = [...children]
      for (const child of children) child.parent = this
    }
    on(event, handler) {
      assert.ok(!this.events.has(event))
      this.events.set(event, handler)
      subscriptions++
      return () => { assert.ok(this.events.delete(event)); subscriptions-- }
    }
    dispose() {
      if (this.disposed) return
      if (this.parent) this.parent.setChildren(this.parent.children.filter(child => child !== this))
      const children = this.children
      this.setChildren([])
      this.disposed = true
      this.owner = null
      this.props = {}
      for (const child of children) child.dispose()
    }
  }
  class Window {
    constructor(options) { this.options = options; window = this }
    setRoot(root) { root.attach(this); this.root = root; return this }
    open() {}
    addShortcut(key, modifiers, callback) {
      this.shortcut = callback
      return () => { this.shortcut = null }
    }
    dispose() {
      this.disposed = true
      this.root?.dispose()
      this.root = null
      this.options = {}
      this.shortcut = null
    }
  }
  const walk = node => [node, ...node.children.flatMap(walk)]
  const all = kind => window.root ? walk(window.root).filter(node => node.kind === kind) : []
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
