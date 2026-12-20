import type { Renderer2, RendererType2 } from '@angular/core';
import { cssName, StyleEngine } from './css.js';

type Listener = (event: any) => boolean | void;

// Event targets in the retained tree receive native control events and propagate
// them to the logical ancestors. No global browser window or document is installed.
class NativeEventTarget {
  readonly eventListeners = new Map<string, Set<Listener>>();
  addEventListener(name: string, callback: Listener, _options?: unknown) {
    const listeners = this.eventListeners.get(name) ?? new Set<Listener>();
    listeners.add(callback); this.eventListeners.set(name, listeners);
  }
  removeEventListener(name: string, callback: Listener, _options?: unknown) {
    const listeners = this.eventListeners.get(name);
    listeners?.delete(callback);
    if (!listeners?.size) this.eventListeners.delete(name);
  }
  deliver(name: string, event: unknown) {
    for (const callback of [...(this.eventListeners.get(name) ?? [])]) callback(event);
  }
}
type Kind = 'element' | 'text' | 'comment';

export class TreeNode extends NativeEventTarget {
  parent: TreeNode | null = null;
  ownerDocument: NativeDocument | null = null;
  get nodeType() { return this.kind === 'element' ? 1 : this.kind === 'text' ? 3 : 8; }
  get tagName() { return this.name.toUpperCase(); }
  get childNodes() { return this.children; }
  get parentElement(): TreeNode | null { return this.parent?.kind === 'element' ? this.parent : null; }
  get isConnected() { return this.ownerDocument?.body.contains(this) === true; }
  get id() { return String(this.properties.get('id') ?? this.getAttribute('id') ?? ''); }
  get disabled() { return Boolean(this.properties.get('disabled') ?? this.hasAttribute('disabled')); }
  get textContent(): string { return this.kind === 'text' ? this.value : this.children.map(child => child.textContent).join(''); }
  contains(node: TreeNode | null): boolean {
    for (; node; node = node.parent) if (node === this) return true;
    return false;
  }
  getRootNode() { return this.ownerDocument; }
  readonly classList = {
    contains: (name: string) => (this.getAttribute('class') || '').split(/\s+/).includes(name),
    add: (...names: string[]) => this.setAttribute('class', [...new Set([...(this.getAttribute('class') || '').split(/\s+/).filter(Boolean), ...names])].join(' ')),
    remove: (...names: string[]) => this.setAttribute('class', (this.getAttribute('class') || '').split(/\s+/).filter(name => name && !names.includes(name)).join(' ')),
    toggle: (name: string, force?: boolean) => { const enabled = force ?? !this.classList.contains(name); if (enabled) this.classList.add(name); else this.classList.remove(name); return enabled; },
  };
  readonly children: TreeNode[] = [];
  readonly listeners = new Map<string, Set<Listener>>();
  readonly properties = new Map<string, unknown>();
  readonly attributes = new Map<string, string>();
  readonly styles = new Map<string, string>();
  readonly style = new Proxy(Object.create(null), {
    get: (_, key) => key === 'setProperty' ? (name: string, value: string, priority = '') => this.styles.set(cssName(name), value + (priority === 'important' ? ' !important' : '')) : key === 'removeProperty' ? (name: string) => { name = cssName(name); const old = this.styles.get(name) ?? ''; this.styles.delete(name); return old; } : key === 'getPropertyValue' ? (name: string) => this.styles.get(cssName(name)) ?? '' : this.styles.get(cssName(String(key))) ?? '',
    set: (_, key, value) => { this.styles.set(cssName(String(key)), String(value)); return true; },
  });
  get checked() { return this.properties.get('checked') === true; }
  set checked(value: boolean) { this.properties.set('checked', Boolean(value)); }
  closest(selector: string): TreeNode | null {
    for (let node: TreeNode | null = this; node; node = node.parent) {
      if (node.matches(selector)) return node;
    }
    return null;
  }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  hasAttribute(name: string) { return this.attributes.has(name); }
  matches(selector: string): boolean {
    if (selector === ':focus') return this.ownerDocument?.activeElement === this;
    if (selector === ':disabled') return this.disabled;
    if (selector === ':read-only') return this.name !== 'input' && this.name !== 'textarea' || this.properties.get('readOnly') === true;
    if (selector === '[dir="rtl"] :scope') return this.closest('[dir="rtl"]') !== null;
    if (selector.includes(',')) return selector.split(',').some(value => this.matches(value.trim()));
    const match = /^([a-zA-Z][a-zA-Z0-9-]*)?(?:\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\])?$/.exec(selector);
    if (!match || (!match[1] && !match[2])) throw Error('Unsupported native selector ' + selector);
    return (!match[1] || this.name === match[1]) && (!match[2] || (this.hasAttribute(match[2]) && (match[3] === undefined || this.getAttribute(match[2]) === match[3])));
  }
  private textValue: string;
  constructor(readonly kind: Kind, readonly name: string, value = '') { super(); this.textValue = value; }
  get value(): string { return this.kind === 'element' ? String(this.properties.get('value') ?? this.getAttribute('value') ?? '') : this.textValue; }
  set value(value: string) {
    if (this.kind === 'element') this.properties.set('value', String(value));
    else this.textValue = value;
  }
  get options(): { selectedIndex: number } {
    return { selectedIndex: this.children.filter(child => child.name === 'option').findIndex(child => child.properties.get('selected') === true || child.hasAttribute('selected') && child.properties.get('selected') !== false) };
  }
  focusNative: (() => void) | null = null;
  focus() { if (!this.focusNative) throw Error('Native focus unavailable for ' + this.name); this.focusNative(); }
  setCustomValidity(message: string) { this.properties.set('validationMessage', message); }
}

function unsupported(operation: string): never {
  throw new Error('Native renderer does not support ' + operation);
}

export class NativeDocument extends NativeEventTarget {
  readonly defaultView = Object.assign(new NativeEventTarget(), {
    navigator: {userAgent: 'Nona GTK Desktop', platform: 'Linux', maxTouchPoints: 0},
    HTMLElement: TreeNode,
    requestAnimationFrame: (callback: (now: number) => void) => setTimeout(() => callback(performance.now()), 16),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  });
  activeElement: TreeNode | null = null;
  constructor(readonly body: TreeNode, css: StyleEngine) {
    super(); body.ownerDocument = this;
    Object.assign(this.defaultView, {getComputedStyle: (node: TreeNode) => {
      const computed = css.computed(node);
      return new Proxy(Object.create(null), {get: (_, key) => key === 'getPropertyValue' ? (name: string) => computed.get(cssName(name)) ?? '' : computed.get(cssName(String(key))) ?? ''});
    }});
  }
  hasFocus() { return this.activeElement !== null; }
  createTreeWalker(root: TreeNode, whatToShow: number, filter?: {acceptNode(node: TreeNode): number}) {
    if (whatToShow !== 1) throw Error('Only element tree traversal is supported');
    const nodes: TreeNode[] = [];
    const visit = (node: TreeNode) => {
      if (node.kind === 'element') {
        const result = filter?.acceptNode(node) ?? 1;
        if (result === 2) return;
        if (result === 1) nodes.push(node);
      }
      node.children.forEach(visit);
    };
    visit(root);
    return {currentNode: root,
      nextNode() { const next = nodes[nodes.indexOf(this.currentNode) + 1]; if (next) this.currentNode = next; return next ?? null; },
      previousNode() { const previous = nodes[nodes.indexOf(this.currentNode) - 1]; if (previous) this.currentNode = previous; return previous ?? null; },
    };
  }
}

export class TreeRenderer implements Renderer2 {
  readonly document: NativeDocument;
  readonly data = Object.create(null);
  readonly css: StyleEngine;
  constructor(readonly host: TreeNode, private readonly changed: () => void = () => {}, stylesheets?: readonly string[]) {
    this.css = new StyleEngine(stylesheets, stylesheets !== undefined);
    this.document = new NativeDocument(host, this.css);
  }
  forComponent(host: TreeNode | null, type: RendererType2 | null): Renderer2 {
    if (!this.css.enabled || !host || !type || !type.styles.length) return this;
    if (type.encapsulation === 3) throw Error('Native CSS does not support Shadow DOM encapsulation');
    const scope = 'nona-' + type.id;
    for (const style of type.styles.flat(Infinity) as string[]) this.css.add(style.replace(/%COMP%/g, scope));
    if (type.encapsulation !== 0) return this;
    host.setAttribute('_nghost-' + scope, '');
    const scoped = Object.create(this) as TreeRenderer;
    scoped.createElement = (name, namespace) => {
      const node = this.createElement(name, namespace);
      node.setAttribute('_ngcontent-' + scope, '');
      return node;
    };
    return scoped;
  }
  destroy() {}
  destroyNode(node: TreeNode) { node.listeners.clear(); node.eventListeners.clear(); node.focusNative = null; if (this.document.activeElement === node) this.document.activeElement = null; }
  createElement(name: string, namespace?: string | null) {
    if (namespace) unsupported('element namespace ' + namespace);
    const node = new TreeNode('element', name); node.ownerDocument = this.document; return node;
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
    if (namespace || /^style$|^on/i.test(name)) unsupported('attribute ' + name);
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
  addClass(node: TreeNode, name: string) {
    const classes = new Set((node.getAttribute('class') || '').split(/\s+/).filter(Boolean));
    classes.add(name); node.setAttribute('class', [...classes].join(' ')); this.changed();
  }
  removeClass(node: TreeNode, name: string) {
    const classes = (node.getAttribute('class') || '').split(/\s+/).filter(value => value && value !== name);
    node.setAttribute('class', classes.join(' ')); this.changed();
  }
  setStyle(node: TreeNode, name: string, value: unknown, flags = 0) { node.styles.set(cssName(name), String(value) + (flags & 1 ? ' !important' : '')); this.changed(); }
  removeStyle(node: TreeNode, name: string) { node.styles.delete(cssName(name)); this.changed(); }
  listen(target: NativeEventTarget | string, name: string, callback: Listener) {
    const parts = name.split('.');
    name = parts.shift()!;
    const modifiers = parts;
    if (typeof target === 'string') {
      const global = target === 'window' ? this.document.defaultView : target === 'document' ? this.document : target === 'body' ? this.host : null;
      if (!global) return unsupported('global event target ' + target);
      const handler = (event: any) => { if (modifiers.includes('prevent')) event.preventDefault(); return callback(event); };
      global.addEventListener(name, handler);
      return () => global.removeEventListener(name, handler);
    }
    if (!(target instanceof TreeNode)) {
      if (!(target instanceof NativeEventTarget)) return unsupported('event target ' + name);
      target.addEventListener(name, callback);
      return () => target.removeEventListener(name, callback);
    }
    const original = callback;
    callback = (event: any) => {
      if (modifiers.includes('self') && event.target !== target) return;
      if (modifiers.includes('prevent')) event.preventDefault();
      if (modifiers.includes('stop')) event.stopPropagation();
      const keys = modifiers.filter(part => !['self','prevent','stop','capture','zoneless','once','passive','control','alt','shift','meta'].includes(part));
      if (keys.length && !keys.includes(String(event.key ?? '').toLowerCase())) return;
      for (const key of ['control','alt','shift','meta']) if (modifiers.includes(key) && !event[key === 'control' ? 'ctrlKey' : key + 'Key']) return;
      return original(event);
    };
    const listeners = target.listeners.get(name) ?? new Set<Listener>();
    target.listeners.set(name, listeners);
    listeners.add(callback);
    return () => {
      listeners.delete(callback);
      if (!listeners.size && target.listeners.get(name) === listeners) target.listeners.delete(name);
    };
  }
  focus(target: TreeNode | null) {
    const previous = this.document.activeElement;
    if (previous === target) return;
    this.document.activeElement = target;
    if (previous) { this.emit(previous, 'blur', {relatedTarget: target}); this.emit(previous, 'focusout', {relatedTarget: target}); }
    if (target) { this.emit(target, 'focus', {relatedTarget: previous}); this.emit(target, 'focusin', {relatedTarget: previous}); }
  }
  emit(target: TreeNode, name: string, event: unknown = {}) {
    const path: NativeEventTarget[] = [];
    for (let node: TreeNode | null = target; node; node = node.parent) path.push(node);
    path.push(this.document, this.document.defaultView);
    let stopped = false;
    const input = Object.assign({target, type: name, defaultPrevented: false,
      composedPath: () => [...path], preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { stopped = true; }}, event);
    let count = 0;
    for (const node of path) {
      node.deliver(name, input);
      if (node instanceof TreeNode) {
        for (const listener of [...(node.listeners.get(name) ?? [])]) {
          if (listener(input) === false) input.preventDefault();
          count++;
        }
      }
      if (stopped) break;
    }
    return count;
  }
}
