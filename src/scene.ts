import { fieldType, formOwner, isSubmitter, submitIfOwned, submitOwner, type BlockAlignment, type TreeNode, type TreeRenderer } from './tree.js';

type Props = Record<string, unknown>;
const trackSize = 10; // Nona 0.38 scrollBars() paints inside the viewport.
export interface NativeElement {
  update(props: Props): void;
  setChildren(children: NativeElement[]): void;
  on(event: string, callback: (event: {text: string; checked: boolean; selectedId: string; keyval?: number; modifiers?: number;
    viewport?: NativeElement['viewport']}) => void): () => void;
  readonly bounds?: {x: number; y: number; width: number; height: number} | null;
  readonly viewport?: {scrollX: number; scrollY: number; viewportWidth: number; viewportHeight: number;
    maxScrollX: number; maxScrollY: number} | null;
  scrollTo?(x: number, y: number): void;
  focus?(): void;
  dispose(): void;
}
export interface NativeWindow {
  setRoot(root: NativeElement): NativeWindow;
  open(): void;
  focus?(): void;
  writeClipboardText?(text: string): unknown;
  dispose(): void;
  addShortcut(keyval: number, modifiers: number, callback: () => void): () => void;
}
export interface Gui {
  Element: new (kind: string, props: Props, children: NativeElement[]) => NativeElement;
  Window: new (options: Props) => NativeWindow;
}
export type SceneListener = Parameters<NativeElement['on']>[1];
export interface ScenePresentation {
  dropPolicy?: {attach():void; refresh():void; dispose():void};
  selectText?(index: number, count: number): void;
  // Return true if the presentation needs a frame independently of Angular.
  resize?(width: number, height: number): boolean | void;
  scroll?(x: number, y: number): void;
  scrollLocks?(): {x:boolean; y:boolean};
  beginFrame(): void;
  endFrame(): void;
  kind(node: TreeNode, fallback: () => string): string;
  visible(node: TreeNode): boolean;
  style(node: TreeNode, kind: string, props: Props): void;
  subscribe(node: TreeNode, kind: string, on: (name: string, fn: SceneListener) => void,
    renderer: TreeRenderer, request: () => void, widget: NativeElement): void;
}
interface RecordEntry {
  kind: string;
  parent: TreeNode | null;
  widget: NativeElement;
  props: Props;
  children: NativeElement[];
  unsubscribe: (() => void)[];
  edited?: boolean;
  optionPage?: { start: number; selected?: TreeNode };
}

const containers = new Set([
  'div', 'form', 'fieldset', 'main', 'header', 'footer', 'nav', 'section', 'article',
  'aside', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'address', 'figure', 'figcaption',
]);
const inline = new Set(['span', 'strong', 'b', 'em', 'i', 'small', 'code', 'kbd', 'mark', 's', 'u', 'time', 'br']);
const headingSizes = new Map([['h1', 26], ['h2', 22], ['h3', 20], ['h4', 18], ['h5', 16], ['h6', 14]]);

// GDK key symbols, not hardware scan codes. GTK still owns Tab traversal, activation
// and editing. Observers run after dispatch and cannot cancel GTK's default action.
const navigationKeys = new Map<number, string>([
  [0xff08, 'Backspace'], [0xff09, 'Tab'], [0xff89, 'Tab'], [0xfe20, 'Tab'],
  [0xff0d, 'Enter'], [0xff8d, 'Enter'], [0xff1b, 'Escape'], [0xff50, 'Home'],
  [0xff51, 'ArrowLeft'], [0xff52, 'ArrowUp'], [0xff53, 'ArrowRight'], [0xff54, 'ArrowDown'],
  [0xff55, 'PageUp'], [0xff56, 'PageDown'], [0xff57, 'End'], [0xff63, 'Insert'], [0xffff, 'Delete'],
]);

function navigationKey(kind: string, keyval: number, modifiers: number) {
  const ctrlKey = !!(modifiers & 4);
  const altKey = !!(modifiers & 8);
  const metaKey = !!(modifiers & 0x14000000); // Super or Meta
  const shiftKey = !!(modifiers & 1) || keyval === 0xfe20;
  let key = navigationKeys.get(keyval);
  if (keyval >= 0xffbe && keyval <= 0xffc9) key = 'F' + (keyval - 0xffbd);
  // Never forward printable password keyvals. Text comes via IME-aware input,
  // not individual keystrokes (including AltGr combinations).
  if (!key && kind !== 'password' && keyval >= 32 && keyval <= 126) {
    const editing = kind === 'entry' || kind === 'textview';
    if (!editing || ((ctrlKey || metaKey) && !altKey)) key = String.fromCharCode(keyval);
  }
  return key ? {key, ctrlKey, altKey, metaKey, shiftKey} : null;
}

function text(node: TreeNode, labels: Labels): string {
  if (labels.hidden(node)) return '';
  if (node.kind === 'text') return node.value;
  if (node.kind === 'comment') return '';
  if (node.name === 'br') return '\n';
  return node.children.map(child => text(child, labels)).join('');
}
function property(node: TreeNode, key: string) {
  return node.properties.get(key) ?? node.attributes.get(key);
}
function layoutWidth(node: TreeNode): number | 'auto' | 'fill' {
  // Attribute values arrive as text. Property bindings use Nona's native types.
  const bound = node.properties.has('width');
  const value = bound ? node.properties.get('width') : node.attributes.get('width');
  // Updates merge into the retained element, so dropping a binding needs an explicit reset.
  if (value == null) return node.name === 'n-text' ? 'fill' : 'auto';
  if (value === 'auto') return 'auto';
  if (value === 'fill') return 'fill';
  const pixels = !bound && typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : value;
  if (typeof pixels === 'number' && Number.isFinite(pixels) && pixels >= 0 && pixels <= 1048576) return pixels;
  throw new RangeError(node.name + ' width requires a number from 0 to 1048576 logical pixels, "auto" or "fill"');
}
function nativeSize(node: TreeNode, key: string, fallback: number, positive = false) {
  const value = node.properties.has(key) ? node.properties.get(key) : node.attributes.get(key);
  if (value == null) return fallback;
  const size = !node.properties.has(key) && typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)
    ? Number(value) : value;
  if (typeof size === 'number' && Number.isFinite(size) && size <= 1048576 && (positive ? size > 0 : size >= 0)) {
    return size;
  }
  throw new RangeError(node.name + ' ' + key + ' requires a finite ' +
    (positive ? 'positive' : 'non-negative') + ' value up to 1048576 logical pixels');
}

function textColor(node: TreeNode, key: string, fallback: string) {
  const value = (node.properties.has(key) ? node.properties.get(key) : node.attributes.get(key)) ?? fallback;
  if (typeof value === 'string' && /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value)) return value;
  throw new TypeError('n-text ' + key + ' requires #RRGGBB or #RRGGBBAA');
}

function nativeTextProperties(node: TreeNode) {
  const align = (node.properties.has('textAlign') ? node.properties.get('textAlign') : node.attributes.get('textAlign')) ?? 'start';
  if (align !== 'start' && align !== 'center' && align !== 'end') {
    throw new TypeError('n-text textAlign requires start, center or end');
  }
  // Nona updates merge with previous values. A cleared binding must reset
  // an existing element to the same defaults as a newly created one.
  return {
    width: layoutWidth(node), height: nativeSize(node, 'height', 32), padding: nativeSize(node, 'padding', 0),
    radius: nativeSize(node, 'radius', 0), fontSize: nativeSize(node, 'fontSize', 16, true),
    lineHeight: nativeSize(node, 'lineHeight', 19.2, true), textAlign: align,
    color: textColor(node, 'color', '#000000'), background: textColor(node, 'background', '#00000000'),
  };
}

function isInline(node: TreeNode): boolean {
  return node.kind !== 'element' || node.ownHidden || (inline.has(node.name) && node.children.every(isInline));
}
function typedField(node: TreeNode) {
  return node.name === 'n-input' && node.attributes.get('data-nona-field') === 'text';
}
// A typed NInput owns the field attributes. Only its inner GTK entry
// receives native activation. Resolve both through the same host.
function entryHost(node: TreeNode): TreeNode {
  return node.name === 'input' && node.parent && typedField(node.parent) ? node.parent : node;
}
export function controlKind(node: TreeNode): string {
  if (node.kind === 'text') return 'text';
  if (typedField(node)) return 'column';
  if (node.name === 'input' || node.name === 'n-input') {
    switch (fieldType(node)) {
      case 'password': return 'password';
      case 'checkbox': return 'toggle';
      case 'submit': case 'button': return 'button';
      case '': case 'text': case 'search': case 'email': case 'url': case 'tel': case 'number': return 'entry';
      default: throw Error('Unsupported native input type');
    }
  }
  if (node.name === 'textarea') return 'textview';
  if (node.name === 'button' || node.name === 'n-button') return 'button';
  if (node.name === 'select') return 'dropdown';
  if (node.name === 'n-row' || (node.name === 'div' && node.classList.contains('make-row'))) return 'row';
  if (node.name === 'n-text' || node.name === 'br') return 'text';
  if (node.name === 'label' || node.name === 'legend' || node.name === 'p' || headingSizes.has(node.name) || inline.has(node.name)) {
    // A wrapping label or paragraph may own real controls. Never flatten them into their captions.
    return node.children.every(isInline) ? 'text' : 'column';
  }
  if (containers.has(node.name) || node.name.includes('-')) return 'column';
  throw Error('Unsupported native element ' + node.name);
}

function labelText(node: TreeNode, labels: Labels): string {
  if (labels.hidden(node) || ['input', 'n-input', 'textarea', 'select', 'button', 'n-button'].includes(node.name)) return '';
  return node.kind === 'text' ? node.value : node.children.map(child => labelText(child, labels)).join('');
}

interface Labels {
  hidden(node: TreeNode): boolean;
  explicit: Map<string, string>;
  references: Map<string, TreeNode>;
}

function collectLabels(node: TreeNode, labels: Labels) {
  if (labels.hidden(node)) return;
  const id = node.id;
  if (id && !labels.references.has(id)) labels.references.set(id, node);
  if (node.name === 'label') {
    const control = node.properties.get('htmlFor') ?? property(node, 'for');
    const caption = labelText(node, labels).trim();
    if (control && caption) labels.explicit.set(String(control), caption);
  }
  for (const child of node.children) collectLabels(child, labels);
}

function accessibleName(node: TreeNode, labels: Labels, fallback = '') {
  // The typed n-input owns the label association, the inner entry owns
  // focus. Its empty-state hint is never part of the editable value.
  const host = entryHost(node);
  if (host !== node) {
    return accessibleName(host, labels, String(property(node, 'placeholder') ?? fallback));
  }
  const references = property(node, 'aria-labelledby');
  if (references) {
    // Resolve in author-specified order, using only caption text, never editable values.
    const parts: string[] = [];
    for (const id of new Set(String(references).trim().split(/\s+/))) {
      const target = labels.references.get(id);
      const caption = target && labelText(target, labels).trim();
      if (caption) parts.push(caption);
    }
    if (parts.length) return parts.join(' ');
  }
  const parentLabel = node.closest('label');
  const label = labels.explicit.get(node.id) ?? (parentLabel ? labelText(parentLabel, labels).trim() || undefined : undefined);
  return String(property(node, 'aria-label') ?? node.properties.get('ariaLabel') ?? label ??
    property(node, 'placeholder') ?? fallback);
}

// Nona 0.38 allows 256 native options. For longer lists, leave room for two
// navigation entries. Their IDs never overlap the logical option indices.
function dropdown(node: TreeNode, labels: Labels, record?: RecordEntry): Props {
  if (node.properties.get('multiple') ?? node.hasAttribute('multiple')) throw Error('Native select does not support multiple');
  const options = node.optionNodes;
  const selected = node.selectedIndex;
  // Keep logical indices stable even as options enter or leave the native list.
  const enabled = options.flatMap((option, index) => option.ownDisabled || labels.hidden(option) ? [] : [index]);
  const size = enabled.length > 256 ? 254 : 256;
  const page = record?.optionPage;
  const keepPage = page && page.selected === options[selected] && page.start < enabled.length && size === 254;
  const start = keepPage ? page.start : Math.floor(Math.max(0, enabled.indexOf(selected)) / size) * size;
  if (record && page && !keepPage) record.optionPage = undefined;
  const items = enabled.slice(start, start + size).map(index => {
    const option = options[index];
    const label = String(property(option, 'label') ?? text(option, labels).trim());
    if (/[\0\u001e\u001f]/.test(label) || (label.length > 341 && new TextEncoder().encode(label).length > 1024)) {
      throw Error('Native option labels allow 1024 UTF-8 bytes without NUL or record and unit separators');
    }
    return {id: String(index), label};
  });
  if (start) items.unshift({id: 'page-' + (start - size), label: '‹ Previous options'});
  if (start + size < enabled.length) items.push({id: 'page-' + (start + size), label: 'More options ›'});
  return {items, selectedId: items.some(item => item.id === String(selected)) ? String(selected) : null,
    accessibleName: accessibleName(node, labels), enabled: !node.disabled, height: 40, width: 'fill'};
}

function properties(node: TreeNode, kind: string, labels: Labels, record?: RecordEntry): Props {
  const fontSize = headingSizes.get(node.name);
  if (kind === 'text') {
    const caption = text(node, labels);
    return {text: caption, ...(node.eventListeners.has('mouseenter') ? {pointerEvents:true} : {}),
      ...(node.name === 'p' ? {wrap: 'word-char', height: 48} : {height: 32}),
      width: 'fill', ...(fontSize ? {fontSize, role: 'heading', accessibleName: accessibleName(node, labels, caption)} : {}),
      ...(node.name === 'n-text' ? nativeTextProperties(node) : {})};
  }
  if (kind === 'button') {
    const caption = node.name === 'input' || node.name === 'n-input' ? node.value : text(node, labels).trim();
    const name = accessibleName(node, labels, caption);
    return {text: caption || name, accessibleName: name, height: 40, width: 160, enabled: !node.disabled};
  }
  if (kind === 'toggle') {
    const label = accessibleName(node, labels);
    const enclosing = node.closest('label');
    // Some libraries put an unbound visible label next to an aria-labelled
    // switch. Match its caption so an unrelated label cannot hide this one.
    const hasVisibleLabel = labels.explicit.has(node.id) || (enclosing && labelText(enclosing, labels).trim()) ||
      (label && node.parent?.children.some(child => child.name === 'label' &&
        !property(child, 'for') && !property(child, 'htmlFor') &&
        labelText(child, labels).trim().replace(/:$/, '') === label.replace(/:$/, '')));
    return {text: hasVisibleLabel ? '' : label, accessibleName: label, checked: node.checked,
      enabled: !node.disabled, height: 40, width: hasVisibleLabel ? 48 : 'auto'};
  }
  if (kind === 'dropdown') return dropdown(node, labels, record);
  if (kind === 'textview') return {text: node.value,
    accessibleName: accessibleName(node, labels), enabled: !node.disabled, editable: !node.readOnly,
    width: 'fill', height: 120, wrap: property(node, 'wrap') !== 'off'};
  // GTK's single-line entry and password controls expose enabled, but no editable flag.
  if (kind === 'entry' || kind === 'password') return {text: node.value,
    accessibleName: accessibleName(node, labels), enabled: !node.disabled && !node.readOnly, height: 40};
  // An auto-sized column with a fill-width hint can consume the entire row.
  // Allocate the entry's share independently of whether the hint is visible.
  if (typedField(node)) return {width: 'fill', gap: 0, padding: 0, align: 'stretch'};
  if (node.name === 'n-column' || node.name === 'n-row') {
    return {gap: nativeSize(node, 'gap', 0), padding: nativeSize(node, 'padding', 0),
      align: 'stretch', width: layoutWidth(node)};
  }
  return {gap: Number(property(node, 'gap') ?? (node.name === 'form' ? 10 : 0)),
    padding: Number(property(node, 'padding') ?? (node.name === 'tui-island' ? 20 : 0)), align: 'stretch'};
}

export class Scene {
  private readonly live = new Map<TreeNode, RecordEntry>();
  private scroller?: NativeElement;
  private stopScroll?: () => void;
  private controlsChanged = false;
  private scrollX = 0;
  private scrollY = 0;
  private opened = false;
  private focusOnMount: TreeNode | null = null;
  private readonly entryOrder: TreeNode[] = [];
  private closed = false;
  private readonly shortcuts = new Set<() => void>();
  readonly window: NativeWindow;
  constructor(private readonly gui: Gui, private readonly renderer: TreeRenderer,
    private readonly request: () => void, private readonly onClose: () => void, options: Props,
    private readonly minContentWidth?: number, private readonly presentation?: ScenePresentation) {
    renderer.document.bounds = node => this.live.get(node)?.widget.bounds;
    renderer.document.isHidden = node => this.hidden(node);
    this.window = new gui.Window({...options, onEvent: (event: {type: string; width?: number; height?: number; active?: boolean}) => {
      if (this.closed) return;
      if (event.type === 'close') onClose();
      if (this.opened && (event.type === 'resize' || event.type === 'scale')) this.refreshDropTargets();
      if (event.type === 'activation' && typeof event.active === 'boolean') renderer.activate(event.active);
      if (event.type === 'resize' && event.width !== undefined && event.height !== undefined) {
        if (presentation?.resize?.(event.width, event.height) !== true || this.closed) return;
        // A synchronous resize during Window.open precedes frame scheduling.
        if (this.opened) request();
        else queueMicrotask(() => { if (!this.closed) request(); });
      }
    }});
  }
  private refreshDropTargets() {
    if (this.closed) return;
    try { this.presentation?.dropPolicy?.refresh(); }
    catch (error) {
      // A newly mounted input must never stay interactive if the lifetime
      // policy cannot be applied to it.
      this.onClose();
      throw error;
    }
  }
  private position(x: number, y: number) {
    // Programmatic reveals and resets are still allowed with overflow:hidden.
    this.scrollX = x;
    this.scrollY = y;
    this.scroller?.scrollTo?.(x,y);
  }
  private moved(view: NonNullable<NativeElement['viewport']>) {
    this.refreshDropTargets();
    const locks = this.presentation?.scrollLocks?.();
    // Nona 0.38 reports a viewport after the native input. Restore the
    // locked axes before notifying Angular. Content shrink can clamp them.
    const x = locks?.x ? Math.min(this.scrollX,view.maxScrollX) : view.scrollX;
    const y = locks?.y ? Math.min(this.scrollY,view.maxScrollY) : view.scrollY;
    this.scrollX = x;
    this.scrollY = y;
    if (x !== view.scrollX || y !== view.scrollY) {
      this.scroller?.scrollTo?.(x,y);
      return;
    }
    this.presentation?.scroll?.(x,y);
  }
  scrollToStart() {
    const root = this.scroller;
    if (!root?.scrollTo) return;
    const view = root.viewport;
    if (view && (view.scrollX || view.scrollY)) this.position(0,0);
  }
  private reveal(widget: NativeElement, block?: BlockAlignment) {
    const root = this.scroller;
    if (!root?.scrollTo) return;
    const view = root.viewport, origin = root.bounds, box = widget.bounds;
    if (!view || !origin || !box) return;
    // Nona reports window-relative border boxes after scrolling but before clipping.
    // The root has no top/left padding. Keep legacy focus placement for
    // oversized fields. Explicit nearest alignment can preserve both edges.
    const offset = (current: number, start: number, size: number, visible: number, max: number,
        align?: BlockAlignment) => {
      const end = start + size - visible;
      let delta: number;
      if (align === 'center') delta = (start + end) / 2;
      else if (align === 'start') delta = start;
      else if (align === 'end') delta = end;
      else if (align === 'nearest' && size > visible) delta = start > 0 ? start : Math.min(0,end);
      else delta = start < 0 || size > visible ? start : Math.max(0,end);
      return Math.max(0, Math.min(max, current + delta));
    };
    const width = view.viewportWidth - (view.maxScrollY ? trackSize : 0);
    const height = view.viewportHeight - (view.maxScrollX ? trackSize : 0);
    const x = offset(view.scrollX, box.x - origin.x, box.width, Math.max(0, width), view.maxScrollX, block && 'nearest');
    const y = offset(view.scrollY, box.y - origin.y, box.height, Math.max(0, height), view.maxScrollY, block);
    if (x !== view.scrollX || y !== view.scrollY) this.position(x,y);
  }
  private activateButton(node: TreeNode, expected?: TreeNode) {
    if (this.closed || node.ownerDocument !== this.renderer.document || !node.isConnected || node.hiddenInTree || node.disabled) return;
    const form = submitOwner(node);
    if (expected && form !== expected) return;
    const active = form && !form.hiddenInTree && !form.disabled ? form : null;
    const click = this.renderer.dispatch(node, 'click', {button: 0});
    if (!this.closed && !click.defaultPrevented && active) submitIfOwned(active, node);
    this.request();
  }
  private activateEntry(node: TreeNode) {
    if (this.closed || node.ownerDocument !== this.renderer.document || !node.isConnected ||
        node.hiddenInTree || node.disabled || node.readOnly) return;
    const entry = entryHost(node);
    const form = formOwner(entry);
    if (!form || form.hiddenInTree || form.disabled) return;
    // Forms with an id can own both fields and submitters outside their
    // subtree. Count fields in the same pass as the default button search.
    // Explicit references to this id all share one result. An entry using
    // ancestry can still submit when an ambiguous external field has no owner.
    const id = form.id;
    let uniqueOwner: boolean | undefined = entry.getAttribute('form') === null ? undefined : true;
    let fields = 0, hasSubmitter = false;
    const visit = (parent: TreeNode, inside: boolean, hidden: boolean): TreeNode | null => {
      for (const child of parent.children) {
        if (child.kind !== 'element' || child.ownerDocument !== this.renderer.document) continue;
        const local = child.name === 'form' ? child === form : inside;
        const invisible = hidden || this.hidden(child);
        const control = entryHost(child);
        const target = control.getAttribute('form');
        const belongs = target === null ? local : !!id && target === id;
        if (belongs && isSubmitter(child)) {
          hasSubmitter = true;
          // A hidden button yields to the next visible one. A disabled
          // default button blocks Enter, including the single-field fallback.
          if (!invisible) return child;
        }
        if (belongs && !invisible && (child.name === 'input' || child.name === 'n-input')) {
          // A form field can join the logical tree before its first GTK frame.
          const kind = controlKind(child);
          if ((kind === 'entry' || kind === 'password') &&
              (target === null || (uniqueOwner ??= formOwner(control) === form))) fields++;
        }
        const found = visit(child, local, invisible);
        if (found) return found;
      }
      return null;
    };
    const root = id ? this.renderer.host : form;
    const submitter = visit(root, root === form, false);
    if (submitter) this.activateButton(submitter, form);
    else if (!hasSubmitter && fields === 1) {
      form.requestSubmit();
      this.request();
    }
  }
  private release(node: TreeNode, record: RecordEntry) {
    for (const off of record.unsubscribe) off();
    record.unsubscribe.length = 0;
    // A detached Angular view may return. Only drop native caches here.
    record.props = {};
    record.children = [];
    node.focusNative = null;
    if (this.renderer.document.activeElement === node) this.renderer.document.activeElement = null;
    this.live.delete(node);
  }
  private hidden(node: TreeNode) {
    return node.ownHidden || this.presentation?.visible(node) === false;
  }
  private sync(node: TreeNode, seen: Set<TreeNode>, labels: Labels,
    replacements: RecordEntry[]): NativeElement {
    const kind = node === this.renderer.host ? 'column' :
      (this.presentation?.kind(node, () => controlKind(node)) ?? controlKind(node));
    if (node.name === 'input' || (node.name === 'n-input' && kind !== 'column')) {
      // A remount must never copy a retained password to an ordinary entry.
      if (node.nativeInputKind !== null && node.nativeInputKind !== kind) {
        throw Error('Changing the native input kind requires separate template branches');
      }
      node.nativeInputKind = kind;
    }
    let entry = this.live.get(node);
    let reattach = false;
    if (entry && entry.kind !== kind) {
      // dispose() destroys the entire native subtree. Detached children keep their window owner.
      if (entry.children.length) {
        this.setChildren(entry.widget, []);
        reattach = true;
      }
      this.release(node, entry);
      entry.widget.dispose();
      entry = undefined;
    }
    // A hidden bootstrap host keeps only the empty window root. Every other
    // hidden subtree drops out of the seen set and releases its GTK resources.
    const hidden = labels.hidden(node);
    let visible = hidden ? [] : node.children.filter(n =>
      n.kind !== 'comment' && (n.kind !== 'text' || n.value.trim()) && !labels.hidden(n));
    if (node.name === 'tui-textfield') {
      visible = [...visible.filter(n => n.name === 'label'), ...visible.filter(n => n.name !== 'label')];
    }
    // A retained widget already has a window owner. Mount its new parent first.
    if (!entry && visible.some(child => this.live.has(child))) reattach = true;
    const children = kind === 'column' || kind === 'row' ? visible.map(n => this.sync(n, seen, labels, replacements)) : [];
    const props: Props = hidden ? {gap: 0, padding: 0, align: 'stretch'} : properties(node, kind, labels, entry);
    if (!hidden) this.presentation?.style(node, kind, props);
    if (node === this.renderer.host && this.minContentWidth !== undefined) {
      props.minWidth = children.length ? this.minContentWidth : 0;
      if (children.length) {
        // Reserve the overlay tracks in the content. Padding the scroller
        // would just move the tracks inward with its viewport.
        const pad = Number(props.padding);
        const prior = entry?.props.padding;
        props.padding = Array.isArray(prior) && prior[0] === pad ? prior :
          [pad, pad + trackSize, pad + trackSize, pad];
      }
    }
    const mounting = !this.opened || !entry;
    if (!entry) {
      const widget = new this.gui.Element(kind, props, reattach ? [] : children);
      this.controlsChanged = true;
      const record: RecordEntry = {kind, widget, parent: node.parent, props, children, unsubscribe: []};
      if (reattach && children.length) replacements.push(record);
      const on = (event: string, callback: Parameters<NativeElement['on']>[1]) =>
        record.unsubscribe.push(widget.on(event, payload => {
          // A delayed native event must not mutate a detached or re-created control.
          if (!this.closed && node.isConnected && !node.hiddenInTree && this.live.get(node) === record) callback(payload);
        }));
      this.presentation?.subscribe(node, kind, on, this.renderer, this.request, widget);
      if (kind === 'button') on('activate', () => this.activateButton(node));
      if (kind === 'toggle') on('change', event => {
        if (this.closed || node.disabled) return;
        node.checked = event.checked;
        record.props.checked = event.checked;
        this.renderer.emit(node, 'input');
        this.renderer.emit(node, 'change', {target: node});
        this.request();
      });
      if (kind === 'dropdown') on('change', event => {
        if (this.closed || node.disabled) return;
        const visibleItems = record.props.items as {id: string}[];
        if (!visibleItems.some(item => item.id === event.selectedId)) return;
        if (event.selectedId.startsWith('page-')) {
          record.optionPage = {start: Number(event.selectedId.slice(5)), selected: node.optionNodes[node.selectedIndex]};
          record.props.selectedId = event.selectedId;
          this.request();
          return;
        }
        const selected = Number(event.selectedId);
        const option = node.optionNodes[selected];
        if (!option || option.disabled || option.ownHidden) return;
        record.optionPage = undefined;
        node.selectOption(selected);
        record.props.selectedId = event.selectedId;
        this.renderer.emit(node, 'input', {target: node});
        this.renderer.emit(node, 'change', {target: node});
        this.request();
      });
      if (kind === 'entry' || kind === 'password' || kind === 'textview') on('input', event => {
        if (this.closed || node.disabled || node.readOnly) return;
        record.edited = true;
        record.props.text = event.text;
        node.value = event.text;
        this.renderer.emit(node, 'input', {target: node});
        this.request();
      });
      if (kind === 'entry' || kind === 'password') on('activate', () => this.activateEntry(node));
      if (['button', 'entry', 'password', 'textview', 'toggle', 'dropdown'].includes(kind)) {
        let preserveOffset = false;
        node.focusNative = widget.focus ? (preventScroll=false) => {
          if (this.closed || !node.isConnected || node.disabled || !record.props.enabled) return;
          if (!preventScroll) this.reveal(widget);
          preserveOffset = preventScroll && this.renderer.document.activeElement !== node;
          widget.focus!();
        } : null;
        for (const type of ['keydown', 'keyup']) on(type, event => {
          if (node.disabled || !record.props.enabled || event.keyval === undefined || !this.renderer.observes(node, type)) return;
          const detail = navigationKey(kind, event.keyval, event.modifiers ?? 0);
          if (!detail) return;
          this.renderer.emit(node, type, detail);
          this.request();
        });
        on('focus', () => {
          if (!preserveOffset) this.reveal(widget);
          preserveOffset = false;
          this.renderer.focus(node);
          this.request();
        });
        on('blur', () => {
          preserveOffset = false;
          if (record.edited) {
            record.edited = false;
            this.renderer.emit(node, 'change');
          }
          if (this.renderer.document.activeElement === node) this.renderer.focus(null);
          this.request();
        });
      }
      if (kind === 'text' && node.eventListeners.has('mouseenter')) {
        on('pointerenter', () => { this.renderer.emit(node, 'mouseenter'); this.request(); });
        on('pointerleave', () => { this.renderer.emit(node, 'mouseleave'); this.request(); });
      }
      this.live.set(node, record);
      entry = record;
    } else {
      const patch: Props = {};
      for (const key of Object.keys(props)) {
        if (key === 'items' && JSON.stringify(props[key]) === JSON.stringify(entry.props[key])) continue;
        if (props[key] !== entry.props[key]) patch[key] = props[key];
      }
      if (Object.keys(patch).length) entry.widget.update(patch);
      if ('text' in patch) entry.edited = false;
      const previousChildren = entry.children;
      if (children.length !== previousChildren.length || children.some((child, i) => child !== previousChildren[i])) {
        this.setChildren(entry.widget, children);
        if (this.scroller && node === this.renderer.host && previousChildren.length &&
            !children.some(child => previousChildren.includes(child))) this.scrollToStart();
      }
      entry.props = props;
      entry.parent = node.parent;
      entry.children = children;
    }
    // A pre-rendered widget mounts when the window opens. Re-evaluate
    // the final order then, but leave retained focus alone on later moves.
    if (mounting && !this.focusOnMount && node.focusNative && props.enabled &&
        (node.focusPending || (node.properties.get('autofocus') ?? node.hasAttribute('autofocus')))) {
      node.focusPending = false;
      this.focusOnMount = node;
    }
    // Nona 0.38 serializes leaf controls in layout order. Include disabled
    // and clipped entries. Map insertion order goes stale after tracked moves.
    if (kind === 'entry' && this.presentation?.selectText) this.entryOrder.push(node);
    seen.add(node);
    return entry.widget;
  }
  private setChildren(widget: NativeElement, children: NativeElement[]) {
    // Reparenting a retained Nona Element can replace the underlying GTK
    // control even when this frame did not allocate any new Elements.
    this.controlsChanged = true;
    widget.setChildren(children);
  }
  private detachMoves() {
    // The old parent may be hidden, removed or visited after the destination.
    // Leave siblings and same-parent reorders in place to preserve their focus.
    const moves = new Map<RecordEntry, Set<NativeElement>>();
    for (const [node, record] of this.live) {
      if (!node.parent || !record.parent || record.parent === node.parent) continue;
      const from = this.live.get(record.parent);
      if (!from) continue;
      const leaving = moves.get(from) ?? new Set<NativeElement>();
      leaving.add(record.widget);
      moves.set(from, leaving);
    }
    for (const [from, leaving] of moves) {
      const kept = from.children.filter(child => !leaving.has(child));
      this.setChildren(from.widget, kept);
      from.children = kept;
    }
  }
  private applyRequests() {
    const doc = this.renderer.document;
    const scroll = doc.pendingScroll;
    const focus = doc.pendingFocus;
    doc.pendingScroll = doc.pendingFocus = undefined;
    const target = this.focusOnMount;
    this.focusOnMount = null;
    if (this.closed) return;
    if (scroll && scroll.target.isConnected && !scroll.target.hiddenInTree) {
      if (!this.scroller) throw Error('scrollIntoView needs a native scrolling surface');
      // An inline span may be folded into one rendered text leaf. Never
      // scroll a visible ancestor on behalf of a hidden descendant.
      let current: TreeNode | null = scroll.target;
      while (current && !this.live.has(current) && !this.hidden(current)) current = current.parent;
      const record = current && this.live.get(current);
      if (record && (current === scroll.target || record.kind === 'text')) this.reveal(record.widget,scroll.block);
    }
    if (focus && focus.target.isConnected && this.live.has(focus.target) && !focus.target.disabled) {
      const node = focus.target;
      if (focus.select) {
        const entry = this.live.get(node)!;
        if (!entry.props.enabled || node.hiddenInTree) return;
        if (entry.kind !== 'entry' || !node.focusNative || !this.presentation?.selectText) {
          throw Error('Native input selection unavailable for ' + node.name);
        }
        // Nona delivers focus via its event queue. GTK has to verify the
        // actual field synchronously, even when focus() appeared to succeed.
        const index = this.entryOrder.indexOf(node);
        if (index < 0) return;
        node.focusNative(false);
        if (!this.closed && node.isConnected && this.live.get(node) === entry &&
            !doc.pendingFocus && !node.disabled && !node.hiddenInTree && this.entryOrder[index] === node) {
          this.presentation.selectText(index,this.entryOrder.length);
        }
      } else if (node.focusNative) node.focusNative(focus.preventScroll);
      else if (node.hasTabIndex && this.scroller?.focus) {
        if (!focus.preventScroll) this.reveal(this.live.get(node)!.widget);
        this.scroller.focus();
        this.renderer.focus(node);
      } else throw Error('Native focus unavailable for ' + node.name);
    } else if (target) {
      target.focusNative?.(target.focusPreventScroll);
      target.focusPreventScroll = false;
    }
  }
  commit() {
    if (this.closed) return;
    this.presentation?.beginFrame();
    try { return this.commitFrame(); }
    catch (error) {
      // Native child mutations can take effect before a later sibling fails.
      // Never leave a partially mounted window with unverified drop targets.
      if (!this.closed && this.opened && this.presentation?.dropPolicy) this.onClose();
      throw error;
    }
    finally { this.presentation?.endFrame(); }
  }
  private commitFrame() {
    this.controlsChanged = false;
    this.entryOrder.length = 0;
    this.focusOnMount = null;
    this.renderer.flushDestroyed();
    this.detachMoves();
    const seen = new Set<TreeNode>();
    const labels: Labels = {explicit: new Map(), references: new Map(), hidden: node => this.hidden(node)};
    collectLabels(this.renderer.host, labels);
    const replacements: RecordEntry[] = [];
    const root = this.sync(this.renderer.host, seen, labels, replacements);
    // A new container must belong to the same window before it can accept retained children.
    // sync visits children first, so restore nested replacements in reverse order.
    for (const record of replacements.reverse()) this.setChildren(record.widget, record.children);
    for (const [node, record] of this.live) {
      if (seen.has(node)) continue;
      this.release(node, record);
      record.widget.dispose();
    }
    // focus() needs an attached native widget. The first frame is attached
    // only after setRoot and open, later frames after all insertions.
    if (this.opened && this.controlsChanged) this.refreshDropTargets();
    if (this.opened) this.applyRequests();
    return root;
  }
  open() {
    const root = this.commit();
    if (!root) throw Error('Scene closed');
    if (this.minContentWidth !== undefined) {
      // Nona measures direct children for overflow. Give the host its natural height.
      this.scroller = new this.gui.Element('column', {scroll: true, align: 'stretch'}, [root]);
      if (this.presentation?.scroll) {
        this.stopScroll = this.scroller.on('viewportchange', event => {
          const view = event.viewport;
          if (!this.closed && view) this.moved(view);
        });
      }
    }
    this.window.setRoot(this.scroller ?? root);
    if (this.scroller && (typeof this.scroller.scrollTo !== 'function' ||
        !('viewport' in this.scroller) || !('bounds' in this.scroller))) {
      throw Error('Native scrolling requires Element.scrollTo, viewport and bounds');
    }
    this.window.open();
    this.presentation?.dropPolicy?.attach();
    this.opened = true;
    this.applyRequests();
  }
  addShortcut(keyval: number, modifiers: number, callback: () => void) {
    if (this.closed) throw Error('Cannot register a shortcut on a closed window');
    if (typeof callback !== 'function') throw new TypeError('Shortcut callback must be a function');
    let active = true;
    const remove = this.window.addShortcut(keyval, modifiers, () => {
      if (active && !this.closed) callback();
    });
    const off = () => {
      if (!active) return;
      active = false;
      this.shortcuts.delete(off);
      remove();
    };
    this.shortcuts.add(off);
    return off;
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.stopScroll?.();
    this.stopScroll = undefined;
    this.entryOrder.length = 0;
    this.focusOnMount = null;
    for (const off of Array.from(this.shortcuts)) off();
    for (const [node, record] of this.live) {
      if (!this.renderer.host.contains(node)) this.renderer.destroyNode(node);
      this.release(node, record);
    }
    this.renderer.dispose();
    this.scroller = undefined;
    try { this.window.dispose(); }
    finally { this.presentation?.dropPolicy?.dispose(); }
  }
}
