import assert from 'node:assert/strict'

export function createTestGui() {
  let window
  let subscriptions = 0
  const clipboard = []
  class Element {
    constructor(kind, props, children) {
      this.kind = kind
      this.props = {...props}
      // Geometry is supplied by tests that exercise a committed Nona viewport.
      this.bounds = null
      this.viewport = null
      this.children = []
      this.setChildren(children)
      this.events = new Map()
    }
    update(props) {
      assert.ok(!this.disposed, 'Cannot update a disposed widget')
      Object.assign(this.props, props)
    }
    scrollTo(x, y) {
      assert.ok(this.props.scroll && !this.disposed && this.owner)
      assert.ok(Number.isFinite(x) && x >= 0 && Number.isFinite(y) && y >= 0)
      const view = this.viewport
      const scrollX = Math.min(x, view.maxScrollX), scrollY = Math.min(y, view.maxScrollY)
      // Bounds are in window coordinates and already include the last scroll.
      for (const child of this.children.flatMap(walk)) {
        const box = child.bounds
        if (box) child.bounds = {...box, x: box.x + view.scrollX - scrollX, y: box.y + view.scrollY - scrollY}
      }
      this.viewport = {...view, scrollX, scrollY}
      return this
    }
    focus() {
      assert.ok(!this.disposed && this.owner, 'Cannot focus a detached control')
      if (this.props.enabled === false) return
      const {bounds, viewport} = this.owner.root
      if (viewport && this.bounds) {
        const {x, y, width, height} = this.bounds
        assert.ok(x + width > bounds.x && y + height > bounds.y &&
          x < bounds.x + viewport.viewportWidth && y < bounds.y + viewport.viewportHeight,
          'Fully clipped GTK control must be revealed before focus')
      }
      this.owner.focused = this
      this.events.get('focus')?.({})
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
      // The native input event follows the edit. A renderer must not have
      // to write the same text back to make it visible in the test control.
      this.events.set(event, event === 'input' ? payload => {
        if (!this.disposed && this.props.enabled !== false && this.props.editable !== false) {
          this.props.text = payload.text
        }
        handler(payload)
      } : handler)
      subscriptions++
      return () => { assert.ok(this.events.delete(event)); subscriptions-- }
    }
    dispose() {
      if (this.disposed) return
      if (this.parent) this.parent.setChildren(this.parent.children.filter(child => child !== this))
      const children = this.children
      this.setChildren([])
      this.disposed = true
      if (this.owner?.focused === this) this.owner.focused = null
      this.owner = null
      this.props = {}
      for (const child of children) child.dispose()
    }
  }
  class Window {
    constructor(options) { this.options = options; window = this; this.shortcuts = new Map() }
    setRoot(root) { root.attach(this); this.root = root; return this }
    open() {}
    // Record even unexpected calls. Validation and teardown belong to the adapter.
    writeClipboardText(text) { clipboard.push(text) }
    addShortcut(key, modifiers, callback) {
      const id = key + '/' + modifiers
      assert.ok(!this.shortcuts.has(id))
      this.shortcuts.set(id, callback)
      return () => { assert.ok(this.shortcuts.delete(id)) }
    }
    dispose() {
      this.disposed = true
      this.root?.dispose()
      this.root = null
      this.options = {}
      assert.equal(this.shortcuts.size, 0)
    }
  }
  const walk = node => [node, ...node.children.flatMap(walk)]
  const all = kind => window.root ? walk(window.root).filter(node => node.kind === kind) : []
  return {
    gui: {Element, Window},
    clipboard,
    all,
    shortcut: (key = 114, modifiers = 4) => window.shortcuts.get(key + '/' + modifiers)(),
    focused: () => window.focused,
    close() {
      window.options.onEvent({type:'close'})
      assert.equal(window.disposed, true)
      assert.equal(subscriptions, 0)
    }
  }
}
