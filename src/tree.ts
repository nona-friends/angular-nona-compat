import type { Renderer2 } from '@angular/core';

type Listener = (event: any) => boolean | void;

// Event targets in the retained tree receive native control events and propagate
// them to the logical ancestors. No global browser window or document is installed.
class NativeEventTarget {
  validateListener?: (name: string) => void;
  readonly eventListeners = new Map<string, Set<Listener>>();
  private readonly once = new WeakMap<Listener, Set<string>>();
  addEventListener(name: string, callback: Listener, options?: unknown) {
    this.addNativeListener(name, callback, options);
  }
  addNativeListener(name: string, callback: Listener, options?: unknown) {
    const scope = this instanceof TreeNode ? this.ownerDocument : this;
    scope?.validateListener?.(name);
    const listeners = this.eventListeners.get(name) ?? new Set<Listener>();
    if (listeners.has(callback)) return;
    if ((options as {once?: boolean} | undefined)?.once) {
      const events = this.once.get(callback) ?? new Set<string>();
      events.add(name);
      this.once.set(callback, events);
    }
    listeners.add(callback); this.eventListeners.set(name, listeners);
  }
  removeEventListener(name: string, callback: Listener, _options?: unknown) {
    this.removeNativeListener(name, callback);
  }
  removeNativeListener(name: string, callback: Listener) {
    this.once.get(callback)?.delete(name);
    const listeners = this.eventListeners.get(name);
    listeners?.delete(callback);
    if (!listeners?.size) this.eventListeners.delete(name);
  }
  deliver(name: string, event: unknown) {
    for (const callback of [...(this.eventListeners.get(name) ?? [])]) {
      if (!this.eventListeners.get(name)?.has(callback)) continue;
      if (this.once.get(callback)?.has(name)) this.removeNativeListener(name, callback);
      callback(event);
    }
  }
}
type Kind = 'element' | 'text' | 'comment';
export type BlockAlignment = 'start' | 'center' | 'end' | 'nearest';
export type TreeMatches = readonly TreeNode[] & {item(index:number):TreeNode | null};

export class TreeNode extends NativeEventTarget {
  parent: TreeNode | null = null;
  ownerDocument: NativeDocument | null = null;
  get nodeType() { return this.kind === 'element' ? 1 : this.kind === 'text' ? 3 : 8; }
  get tagName() { return this.name.toUpperCase(); }
  get childNodes() { return this.children; }
  get parentNode(): TreeNode | null { return this.parent; }
  get parentElement(): TreeNode | null { return this.parent?.kind === 'element' ? this.parent : null; }
  get isConnected() {
    const doc = this.ownerDocument;
    return !!doc && (doc.documentElement ?? doc.body).contains(this);
  }
  get id() { return String(this.properties.get('id') ?? this.getAttribute('id') ?? ''); }
  get hasTabIndex() { return this.hasAttribute('tabindex') || this.properties.has('tabIndex'); }
  // Reflect [hidden] into the same attribute used by hidden and [attr.hidden].
  // Keep the node attached so Angular can update its state while it has no widget.
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value: boolean) {
    if (value) this.setAttribute('hidden', '');
    else this.removeAttribute('hidden');
  }
  get ownHidden() {
    return this.hidden || ((this.name === 'input' || this.name === 'n-input') && fieldType(this) === 'hidden');
  }
  get hiddenInTree() {
    for (let node: TreeNode | null = this; node; node = node.parent) {
      if (node.ownHidden) return true;
    }
    return false;
  }
  get ownDisabled() { return Boolean(this.properties.get('disabled') ?? this.hasAttribute('disabled')); }
  get disabled() {
    if (this.ownDisabled) return true;
    // Native controls can be nested under component hosts and a disabled
    // fieldset. The first direct legend stays active, even when it wraps controls.
    let branch: TreeNode = this;
    while (branch.parent) {
      const group: TreeNode = branch.parent;
      if (group.name === 'fieldset' && group.ownDisabled) {
        const exempt = branch.name === 'legend' && group.children.find(node => node.name === 'legend') === branch;
        if (!exempt) return true;
      }
      branch = group;
    }
    return false;
  }
  get readOnly() {
    return Boolean(this.properties.get('readOnly') ?? this.properties.get('readonly') ?? this.hasAttribute('readonly'));
  }
  get textContent(): string { return this.kind === 'text' ? this.value : this.children.map(child => child.textContent).join(''); }
  get innerHTML(): string { return unsupported('innerHTML'); }
  set innerHTML(_value: string) { unsupported('innerHTML'); }
  get outerHTML(): string { return unsupported('outerHTML'); }
  set outerHTML(_value: string) { unsupported('outerHTML'); }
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
        get: (_, key) => key === 'setProperty' ? (name: string, value: string) => this.styles.set(name, value) : key === 'removeProperty' ? (name: string) => { const old = this.styles.get(name) ?? ''; this.styles.delete(name); return old; } : key === 'getPropertyValue' ? (name: string) => this.styles.get(name) ?? '' : this.styles.get(String(key)) ?? '',
    set: (_, key, value) => {
      const changed = this.styles.get(String(key)) !== String(value);
      this.styles.set(String(key), String(value));
      if (changed && key === 'opacity' && this.properties.has('native:animation')) this.ownerDocument?.invalidate?.();
      return true;
    },
  });
  get checked() { return Boolean(this.properties.get('checked') ?? this.hasAttribute('checked')); }
  set checked(value: boolean) { this.properties.set('checked', Boolean(value)); }
  closest(selector: string): TreeNode | null {
    // Keep :scope anchored to the original element throughout the walk.
    const test = this.ownerDocument?.selectorMatcher?.(this, selector);
    for (let node: TreeNode | null = this; node; node = node.parentElement) {
      if (node.kind === 'element' && (test ? test(node) : node.matches(selector))) return node;
    }
    return null;
  }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  setAttribute(name: string, value: string) {
    const repaint = name === 'class' && this.getAttribute(name) !== value;
    if (name === 'id' && this.properties.has(name)) this.properties.set(name, String(value));
    if (name === 'tabindex' && this.properties.has('tabIndex')) this.properties.set('tabIndex', Number(value));
    this.attributes.set(name, String(value));
    if (repaint) this.ownerDocument?.invalidate?.();
  }
  removeAttribute(name: string) {
    if (name === 'id') this.properties.delete(name);
    if (name === 'tabindex') this.properties.delete('tabIndex');
    if (this.attributes.delete(name) && name === 'class') this.ownerDocument?.invalidate?.();
  }
  querySelector(selector: string): TreeNode | null {
    const query = this.ownerDocument?.query;
    if (!query) return unsupported('querySelector outside a native workspace');
    return query(this, selector);
  }
  querySelectorAll(selector: string): TreeMatches {
    const query = this.ownerDocument?.queryAll;
    if (!query) return unsupported('querySelectorAll outside a native workspace');
    return query(this, selector);
  }
  // Read the last frame published by the native layout engine. A retained
  // node may have no widget, or be detached before the next frame commits.
  private size(axis: 'width' | 'height'): number {
    if (!this.isConnected || this.hiddenInTree) return 0;
    const bounds = this.ownerDocument?.bounds?.(this);
    return bounds ? Math.round(bounds[axis]) : 0;
  }
  get offsetWidth() { return this.size('width'); }
  get offsetHeight() { return this.size('height'); }
  scrollIntoView(options: {block?: BlockAlignment; inline?: string; behavior?: string} | boolean = {}) {
    const settings: {block?:BlockAlignment; inline?:string; behavior?:string} =
      typeof options === 'boolean' ? {block:options ? 'start' : 'end'} : options;
    const block = settings.block ?? 'start';
    if (!['start','center','end','nearest'].includes(block) ||
        (settings.inline ?? 'nearest') !== 'nearest' ||
        !['auto','instant'].includes(settings.behavior ?? 'auto') ||
        Object.keys(settings).some(key => !['block','inline','behavior'].includes(key))) {
      return unsupported('scrollIntoView options');
    }
    if (!this.isConnected || this.hiddenInTree) return;
    this.ownerDocument!.pendingScroll = {target:this, block};
    this.ownerDocument!.invalidate?.();
  }
  hasAttribute(name: string) { return this.attributes.has(name); }
  matches(selector: string): boolean {
    const compile = this.ownerDocument?.selectorMatcher;
    if (compile) return compile(this, selector)(this);
    if (this.kind !== 'element') return false;
    // Standalone renderer consumers can run without the workspace CSS engine.
    if (selector === ':focus') return this.ownerDocument?.activeElement === this;
    if (selector === ':disabled') return this.disabled;
    if (selector === ':read-only') return !['input', 'n-input', 'textarea'].includes(this.name) || this.readOnly;
    if (selector === '[dir="rtl"] :scope') return this.closest('[dir="rtl"]') !== null;
    if (selector.includes(',')) return selector.split(',').some(value => this.matches(value.trim()));
    const match = /^([a-zA-Z][a-zA-Z0-9-]*)?(?:\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\])?$/.exec(selector);
    if (!match || (!match[1] && !match[2])) throw Error('Unsupported native selector ' + selector);
    return (!match[1] || this.name === match[1]) && (!match[2] || (this.hasAttribute(match[2]) && (match[3] === undefined || this.getAttribute(match[2]) === match[3])));
  }
  private textValue: string;
  constructor(readonly kind: Kind, readonly name: string, value = '') { super(); this.textValue = value; }
  get value(): string {
    if (this.kind !== 'element') return this.textValue;
    if (this.name === 'select') return this.optionNodes[this.selectedIndex]?.value ?? '';
    if (this.properties.has('value')) return String(this.properties.get('value') ?? '');
    if (this.name === 'option' && !this.hasAttribute('value')) return this.textContent.trim();
    return this.getAttribute('value') ?? (this.name === 'textarea' ? this.textContent : '');
  }
  set value(value: string) {
    if (this.kind === 'element') this.properties.set('value', String(value));
    else this.textValue = value;
  }
  get optionNodes() { return this.children.filter(child => child.name === 'option'); }
  private pickedOption?: TreeNode;
  clearSelectionReference() { this.pickedOption = undefined; }
  get selectedIndex(): number {
    const options = this.optionNodes;
    if (this.properties.has('value') || this.hasAttribute('value')) {
      const bound = String(this.properties.get('value') ?? this.getAttribute('value') ?? '');
      // Two options may have the same value. Keep a user's exact choice
      // across a tracked reorder or an Angular write of the same value.
      const picked = this.pickedOption;
      if (picked && picked.parent === this && !picked.ownDisabled && picked.value === bound) {
        return options.indexOf(picked);
      }
      this.clearSelectionReference();
      return options.findIndex(option => option.value === bound);
    }
    if (this.properties.has('selectedIndex')) {
      const index = Number(this.properties.get('selectedIndex'));
      return Number.isInteger(index) && index >= 0 && index < options.length ? index : -1;
    }
    const selected = options.findIndex(option => Boolean(option.properties.get('selected') ?? option.hasAttribute('selected')));
    return selected === -1 ? options.findIndex(option => !option.ownDisabled && !option.ownHidden) : selected;
  }
  get options() { return { selectedIndex: this.selectedIndex }; }
  selectOption(index: number) {
    const options = this.optionNodes;
    if (!options[index] || options[index].ownDisabled || options[index].hiddenInTree) return;
    if (this.properties.has('value') || this.hasAttribute('value')) {
      this.value = options[index].value;
      this.pickedOption = options[index];
    }
    if (this.properties.has('selectedIndex')) this.properties.set('selectedIndex', index);
    options.forEach((option, position) => option.properties.set('selected', position === index));
  }
  focusNative: ((preventScroll?: boolean) => void) | null = null;
  focusPending = false;
  focusPreventScroll = false;
  // Outlives a GTK widget when a template is hidden or detached.
  nativeInputKind: string | null = null;
  select() {
    if (this.name !== 'input' || !['','text','search','url','tel'].includes(fieldType(this))) {
      return unsupported('select() requires a single-line text or search input');
    }
    if (!this.ownerDocument || !this.isConnected || this.hiddenInTree || this.disabled) return;
    // Wait for the native input and its current value, even during insertion.
    this.ownerDocument.pendingFocus = {target:this, preventScroll:false, select:true};
    this.ownerDocument.invalidate?.();
  }
  focus(options?: {preventScroll?: boolean; focusVisible?: boolean}) {
    if (this.hiddenInTree || this.disabled) return;
    const preventScroll = !!options?.preventScroll;
    if (this.isConnected && this.ownerDocument &&
        (this.ownerDocument.pendingScroll || this.ownerDocument.pendingFocus)) {
      // A retained control may still be outside the native clip. Scroll
      // after layout before asking the host to focus its control. Keep
      // the last explicit request, even if it allows scrolling.
      this.ownerDocument.pendingFocus = {target:this, preventScroll};
      this.ownerDocument.invalidate?.();
      return;
    }
    // A view can ask for focus between Angular insertion and the native frame.
    if (!this.focusNative && ['input','textarea','button','select','a'].includes(this.name)) {
      this.focusPending = this.isConnected;
      this.focusPreventScroll = preventScroll;
      return;
    }
    if (!this.focusNative && this.hasTabIndex && this.isConnected) {
      this.ownerDocument!.pendingFocus = {target:this, preventScroll};
      this.ownerDocument!.invalidate?.();
      return;
    }
    if (!this.focusNative) throw Error('Native focus unavailable for ' + this.name);
    this.focusNative(preventScroll);
  }
  submitNative: ((submitter: TreeNode | null) => void) | null = null;
  requestSubmit(submitter: TreeNode | null = null) {
    if (this.name !== 'form') return unsupported('requestSubmit on ' + this.name);
    if (submitter !== null && (!(submitter instanceof TreeNode) || !isSubmitter(submitter))) {
      throw new TypeError('requestSubmit expects a submit button');
    }
    if (!submitIfOwned(this, submitter)) {
      throw Error('Submit button belongs to a different form');
    }
  }
  setCustomValidity(message: string) { this.properties.set('validationMessage', message); }
}

export function fieldType(node: TreeNode) {
  return String(node.properties.get('type') ?? node.getAttribute('type') ?? '').toLowerCase();
}

export function isSubmitter(node: TreeNode) {
  if (node.name === 'button') {
    const type = fieldType(node);
    return type !== 'button' && type !== 'reset';
  }
  return (node.name === 'input' || node.name === 'n-input' || node.name === 'n-button') && fieldType(node) === 'submit';
}

// Resolve only on activation, never once per control per rendered frame. An
// explicit form attribute overrides ancestry even when it is empty or stale.
export function formOwner(control: TreeNode): TreeNode | null {
  const doc = control.ownerDocument;
  if (!doc || !control.isConnected) return null;
  const id = control.getAttribute('form');
  if (id === null) {
    const form = control.closest('form');
    return form?.ownerDocument === doc ? form : null;
  }
  if (!id) return null;
  let match: TreeNode | null = null;
  // A hidden duplicate or an unrelated element with the same id is ambiguous too.
  const unique = (node: TreeNode): boolean => {
    if (node.kind !== 'element' || node.ownerDocument !== doc) return true;
    if (node.id === id) {
      if (match || node.name !== 'form') return false;
      match = node;
    }
    for (const child of node.children) if (!unique(child)) return false;
    return true;
  };
  return unique(doc.host) ? match : null;
}

export function submitOwner(button: TreeNode): TreeNode | null {
  return isSubmitter(button) ? formOwner(button) : null;
}

// Return false only for an invalid owner. A click handler can replace the
// form synchronously, whereas an explicit requestSubmit must report misuse.
export function submitIfOwned(form: TreeNode, submitter: TreeNode | null): boolean {
  if (submitter && submitOwner(submitter) !== form) return false;
  if (form.isConnected && !form.hiddenInTree && !form.disabled && !submitter?.disabled && !submitter?.hiddenInTree) {
    form.submitNative?.(submitter);
  }
  return true;
}

function unsupported(operation: string): never {
  throw new Error('Native renderer does not support ' + operation);
}

export class NativeDocument extends NativeEventTarget {
  childrenChanged?: () => void;
  invalidate?: () => void;
  query?: (root:TreeNode, selector:string, includeRoot?:boolean) => TreeNode | null;
  queryAll?: (root:TreeNode, selector:string, includeRoot?:boolean) => TreeMatches;
  selectorMatcher?: (scope:TreeNode, selector:string) => (node:TreeNode) => boolean;
  bounds?: (node:TreeNode) => {width:number; height:number} | null | undefined;
  isHidden?: (node:TreeNode) => boolean;
  pendingScroll?: {target:TreeNode; block:BlockAlignment};
  pendingFocus?: {target:TreeNode; preventScroll:boolean; select?:boolean};
  readonly defaultView = Object.assign(new NativeEventTarget(), {
    navigator: {userAgent: 'Nona GTK Desktop', platform: 'Linux', maxTouchPoints: 0},
    HTMLElement: TreeNode,
    requestAnimationFrame: (callback: (now: number) => void) => setTimeout(() => callback(performance.now()), 16),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  });
  activeElement: TreeNode | null = null;
  windowActive = false;
  // A module-level Angular value provider can capture the document before
  // the root component selector is known. Bind its real host exactly once.
  private root?: TreeNode;
  constructor(body?: TreeNode, private readonly page?: {body:TreeNode; documentElement:TreeNode}) {
    super();
    if (page) page.body.ownerDocument = page.documentElement.ownerDocument = this;
    if (body) this.attachHost(body);
  }
  attachHost(body: TreeNode) {
    if (this.root) throw Error('Native document already attached');
    this.root = body;
    body.ownerDocument = this;
  }
  get body() { return this.page?.body ?? this.host; }
  get documentElement() { return this.page?.documentElement; }
  get host(): TreeNode {
    if (!this.root) throw Error('Native document body is unavailable before Angular bootstrap');
    return this.root;
  }
  hasFocus() { return this.windowActive; }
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
  private readonly destroyedRoots = new Set<TreeNode>();
  constructor(readonly host: TreeNode, private readonly changed: () => void = () => {},
    document = new NativeDocument()) {
    this.document = document;
    this.document.attachHost(host);
    this.document.invalidate = changed;
    if (host.name === 'form') this.bindForm(host);
  }
  // Programmatic submission dispatches only a logical event. Never send a
  // request, navigate, or synthesize a click. Ignore a recursive submission
  // of the same form while its handler is running.
  private bindForm(form: TreeNode) {
    let submitting = false;
    form.submitNative = submitter => {
      if (submitting || form.ownerDocument !== this.document) return;
      submitting = true;
      try { this.emit(form, 'submit', {submitter}); }
      finally { submitting = false; this.changed(); }
    };
  }
  // This renderer is shared by every component. Angular calls destroy() per component.
  destroy() {}
  destroyNode(node: TreeNode) {
    // Angular can report only a view root, before its ngOnDestroy hooks run.
    // removeChild alone also occurs for moves and detachable views.
    if (!this.destroyedRoots.size) Promise.resolve().then(() => this.flushDestroyed());
    this.destroyedRoots.add(node);
  }
  flushDestroyed() {
    for (const node of this.destroyedRoots) {
      if (node === this.host || !this.host.contains(node)) this.clearSubtree(node);
    }
    this.destroyedRoots.clear();
  }
  private clearSubtree(node: TreeNode) {
    for (const child of node.children) this.clearSubtree(child);
    node.children.length = 0;
    node.parent = null;
    node.ownerDocument = null;
    node.focusNative = null;
    node.focusPending = false;
    node.submitNative = null;
    if (node.name === 'select') node.clearSelectionReference();
    if (this.document.activeElement === node) this.document.activeElement = null;
    node.listeners.clear();
    node.eventListeners.clear();
    node.properties.clear();
    node.attributes.clear();
    node.styles.clear();
    if (node.kind !== 'element') node.value = '';
  }
  dispose() {
    this.document.pendingScroll = this.document.pendingFocus = undefined;
    this.document.childrenChanged = this.document.validateListener = undefined;
    this.document.defaultView.validateListener = undefined;
    if (this.document.documentElement) {
      for (const node of [this.document.documentElement, this.document.body]) {
        node.ownerDocument = null;
        node.eventListeners.clear();
        node.listeners.clear();
      }
    }
    this.document.selectorMatcher = undefined;
    this.document.isHidden = undefined;
    this.document.bounds = this.document.queryAll = this.document.query = this.document.invalidate = undefined;
    this.flushDestroyed();
    this.clearSubtree(this.host);
    this.document.activeElement = null;
    this.document.windowActive = false;
    this.document.eventListeners.clear();
    this.document.defaultView.eventListeners.clear();
  }
  createElement(name: string, namespace?: string | null) {
    if (namespace) unsupported('element namespace ' + namespace);
    const node = new TreeNode('element', name);
    node.ownerDocument = this.document;
    if (name === 'form') this.bindForm(node);
    return node;
  }
  private characterData(kind: 'text' | 'comment', value: string) {
    const node = new TreeNode(kind, '', value);
    node.ownerDocument = this.document;
    return node;
  }
  createText(value: string) { return this.characterData('text', value); }
  createComment(value: string) { return this.characterData('comment', value); }
  appendChild(parent: TreeNode, child: TreeNode) { this.insertBefore(parent, child, null); }
  insertBefore(parent: TreeNode | null, child: TreeNode, anchor: TreeNode | null) {
    // A ViewContainerRef can create an anchor before projection attaches its host.
    if (parent == null) return;
    if (anchor && anchor.parent !== parent) throw new Error('Invalid insertion anchor');
    if (child === anchor) return;
    for (let ancestor: TreeNode | null = parent; ancestor; ancestor = ancestor.parent) {
      if (ancestor === child) throw new Error('Insertion would create a tree cycle');
    }
    if (child.parent) this.removeChild(child.parent, child);
    const index = anchor ? parent.children.indexOf(anchor) : parent.children.length;
    parent.children.splice(index, 0, child);
    child.parent = parent;
    if (this.document.childrenChanged && parent.isConnected) this.document.childrenChanged();
    this.changed();
  }
  removeChild(parent: TreeNode | null, child: TreeNode) {
    // Angular can detach an embedded view without supplying the host.
    parent ??= child.parent;
    if (!parent || child.parent !== parent) return;
    parent.children.splice(parent.children.indexOf(child), 1);
    child.parent = null;
    if (this.document.childrenChanged && parent.isConnected) this.document.childrenChanged();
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
    node.setAttribute(name, value);
    this.changed();
  }
  removeAttribute(node: TreeNode, name: string, namespace?: string | null) {
    if (namespace) unsupported('attribute namespace ' + namespace);
    node.removeAttribute(name);
    this.changed();
  }
  setProperty(node: TreeNode, name: string, value: unknown) {
    if (['innerHTML', 'outerHTML', 'className', 'style', 'textContent'].includes(name)) {
      unsupported('property ' + name);
    }
    if (name === 'id') node.setAttribute('id', String(value));
    if (name === 'tabIndex') node.setAttribute('tabindex', String(value));
    if (name === 'hidden') node.hidden = Boolean(value);
    else node.properties.set(name, value);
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
  setStyle(node: TreeNode, name: string, value: unknown) { node.styles.set(name, String(value)); this.changed(); }
  removeStyle(node: TreeNode, name: string) { node.styles.delete(name); this.changed(); }
  // Page contexts participate in bubbling without changing Angular's
  // parentNode() and sibling traversal at the application root.
  private eventParent(node: TreeNode): TreeNode | null {
    if (node === this.host && this.document.documentElement) return this.document.body;
    return node.parent;
  }
  observes(target: TreeNode, name: string) {
    if (this.document.eventListeners.has(name) || this.document.defaultView.eventListeners.has(name)) return true;
    for (let node: TreeNode | null = target; node; node = this.eventParent(node)) {
      if (node.listeners.has(name) || node.eventListeners.has(name)) return true;
    }
    return false;
  }
  listen(target: NativeEventTarget | string, name: string, callback: Listener) {
    const parts = name.split('.');
    name = parts.shift()!;
    const modifiers = parts.map(part => part.toLowerCase());
    if (typeof target === 'string') {
      const global = target === 'window' ? this.document.defaultView : target === 'document' ? this.document : target === 'body' ? this.document.body : null;
      if (!global) return unsupported('global event target ' + target);
      target = global;
    }
    if (!(target instanceof NativeEventTarget)) return unsupported('event target ' + name);
    if (target instanceof TreeNode) this.document.validateListener?.(name);
    const keys = modifiers.filter(part => !['self','prevent','stop','capture','zoneless','once','passive','control','alt','shift','meta'].includes(part));
    const keyboard = name === 'keydown' || name === 'keyup';
    const original = callback;
    callback = (event: any) => {
      if (modifiers.includes('self') && event.target !== target) return;
      if (keys.length) {
        const key = String(event.key ?? '').toLowerCase();
        if (!keys.includes(key === ' ' ? 'space' : key === '.' ? 'dot' : key)) return;
      }
      for (const key of ['control','alt','shift','meta']) {
        const required = modifiers.includes(key);
        if ((required || (keyboard && keys.length)) && required !== !!event[key === 'control' ? 'ctrlKey' : key + 'Key']) return;
      }
      if (modifiers.includes('prevent')) event.preventDefault();
      if (modifiers.includes('stop')) event.stopPropagation();
      return original(event);
    };
    if (!(target instanceof TreeNode)) {
      target.addNativeListener(name, callback);
      return () => target.removeNativeListener(name, callback);
    }
    const listeners = target.listeners.get(name) ?? new Set<Listener>();
    target.listeners.set(name, listeners);
    listeners.add(callback);
    return () => {
      listeners.delete(callback);
      if (!listeners.size && target.listeners.get(name) === listeners) target.listeners.delete(name);
    };
  }
  focus(target: TreeNode | null) {
    if (target?.hiddenInTree) return;
    const previous = this.document.activeElement;
    if (previous === target) return;
    this.document.activeElement = target;
    if (previous) { this.emit(previous, 'blur', {relatedTarget: target}); this.emit(previous, 'focusout', {relatedTarget: target}); }
    if (target) { this.emit(target, 'focus', {relatedTarget: previous}); this.emit(target, 'focusin', {relatedTarget: previous}); }
  }
  // The top-level GTK window can be inactive while retaining the focused
  // control. Do not blur that control or change the user's text selection.
  activate(active: boolean) {
    if (this.document.windowActive === active) return;
    this.document.windowActive = active;
    const view = this.document.defaultView;
    const type = active ? 'focus' : 'blur';
    const event = {type, target:view, currentTarget:view as NativeEventTarget | null,
      relatedTarget:null, bubbles:false, cancelable:false, defaultPrevented:false,
      preventDefault() {}, stopPropagation() {}};
    try { view.deliver(type,event); }
    finally { event.currentTarget = null; }
  }
  emit(target: TreeNode, name: string, event: unknown = {}) {
    return this.dispatch(target, name, event).count;
  }
  dispatch(target: TreeNode, name: string, event: unknown = {}) {
    if (target.hiddenInTree) return {count: 0, defaultPrevented: false};
    const path: NativeEventTarget[] = [];
    for (let node: TreeNode | null = target; node; node = this.eventParent(node)) path.push(node);
    path.push(this.document, this.document.defaultView);
    let stopped = false;
    const input = Object.assign({target, type: name, currentTarget: null as NativeEventTarget | null, defaultPrevented: false,
      composedPath: () => [...path], preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { stopped = true; }}, event);
    let count = 0;
    for (const node of path) {
      input.currentTarget = node;
      node.deliver(name, input);
      if (node instanceof TreeNode) {
        for (const listener of [...(node.listeners.get(name) ?? [])]) {
          if (listener(input) === false) input.preventDefault();
          count++;
        }
      }
      // Element focus and blur stay at their target. Only focusin/out bubble.
      if (stopped || name === 'focus' || name === 'blur') break;
    }
    input.currentTarget = null;
    return {count, defaultPrevented: input.defaultPrevented};
  }
}
