import type { Renderer2 } from '@angular/core';

type Listener = (event: unknown) => boolean | void;
type Kind = 'element' | 'text' | 'comment';

export class TreeNode {
  parent: TreeNode | null = null;
  readonly children: TreeNode[] = [];
  readonly listeners = new Map<string, Set<Listener>>();
  readonly properties = new Map<string, unknown>();
  readonly attributes = new Map<string, string>();
  constructor(readonly kind: Kind, readonly name: string, public value = '') {}
}

function unsupported(operation: string): never {
  throw new Error('Native renderer does not support ' + operation);
}

export class TreeRenderer implements Renderer2 {
  readonly data = Object.create(null);
  constructor(readonly host: TreeNode, private readonly changed: () => void = () => {}) {}
  destroy() {}
  destroyNode(node: TreeNode) { node.listeners.clear(); }
  createElement(name: string, namespace?: string | null) {
    if (namespace) unsupported('element namespace ' + namespace);
    return new TreeNode('element', name);
  }
  createText(value: string) { return new TreeNode('text', '', value); }
  createComment(value: string) { return new TreeNode('comment', '', value); }
  appendChild(parent: TreeNode, child: TreeNode) { this.insertBefore(parent, child, null); }
  insertBefore(parent: TreeNode, child: TreeNode, anchor: TreeNode | null) {
    if (anchor && anchor.parent !== parent) throw new Error('Invalid insertion anchor');
    if (child === anchor) return;
    for (let ancestor: TreeNode | null = parent; ancestor; ancestor = ancestor.parent) {
      if (ancestor === child) throw new Error('Insertion would create a tree cycle');
    }
    if (child.parent) this.removeChild(child.parent, child);
    const index = anchor ? parent.children.indexOf(anchor) : parent.children.length;
    parent.children.splice(index, 0, child);
    child.parent = parent;
    this.changed();
  }
  removeChild(parent: TreeNode | null, child: TreeNode) {
    // Angular can detach an embedded view without supplying the host.
    parent ??= child.parent;
    if (!parent || child.parent !== parent) return;
    parent.children.splice(parent.children.indexOf(child), 1);
    child.parent = null;
    this.changed();
  }
  selectRootElement(host: TreeNode | string, preserveContent = false) {
    if (typeof host === 'string') {
      if (host !== this.host.name) return unsupported('root selector ' + host);
      host = this.host;
    }
    if (!preserveContent) {
      for (const child of [...host.children]) this.removeChild(host, child);
    }
    return host;
  }
  parentNode(node: TreeNode) { return node.parent; }
  nextSibling(node: TreeNode) {
    const siblings = node.parent?.children;
    return siblings?.[siblings.indexOf(node) + 1] ?? null;
  }
  setAttribute(node: TreeNode, name: string, value: string, namespace?: string | null) {
    if (namespace || /^style$|^class$|^on/i.test(name)) unsupported('attribute ' + name);
    node.attributes.set(name, value);
    this.changed();
  }
  removeAttribute(node: TreeNode, name: string, namespace?: string | null) {
    if (namespace) unsupported('attribute namespace ' + namespace);
    node.attributes.delete(name);
    this.changed();
  }
  setProperty(node: TreeNode, name: string, value: unknown) {
    if (['innerHTML', 'outerHTML', 'className', 'style', 'textContent'].includes(name)) {
      unsupported('property ' + name);
    }
    node.properties.set(name, value);
    this.changed();
  }
  setValue(node: TreeNode, value: string) { node.value = value; this.changed(); }
  addClass() { unsupported('CSS classes'); }
  removeClass() { unsupported('CSS classes'); }
  setStyle() { unsupported('CSS styles'); }
  removeStyle() { unsupported('CSS styles'); }
  listen(target: TreeNode | string, name: string, callback: Listener) {
    if (!(target instanceof TreeNode)) return unsupported('global event ' + name);
    const listeners = target.listeners.get(name) ?? new Set<Listener>();
    target.listeners.set(name, listeners);
    listeners.add(callback);
    return () => {
      listeners.delete(callback);
      if (!listeners.size && target.listeners.get(name) === listeners) target.listeners.delete(name);
    };
  }
  emit(target: TreeNode, name: string, event: unknown = {}) {
    const listeners = [...(target.listeners.get(name) ?? [])];
    for (const listener of listeners) listener(event);
    return listeners.length;
  }
}
