import type { TreeNode, TreeRenderer } from './tree.js';

type Props = Record<string, unknown>;
export interface NativeElement {
  update(props: Props): void;
  setChildren(children: NativeElement[]): void;
  on(event: string, callback: (event: {text: string; checked: boolean; selectedId: string}) => void): () => void;
  focus?(): void;
  dispose(): void;
}
export interface NativeWindow {
  setRoot(root: NativeElement): NativeWindow;
  open(): void;
  focus?(): void;
  dispose(): void;
  addShortcut(keyval: number, modifiers: number, callback: () => void): () => void;
}
export interface Gui {
  Element: new (kind: string, props: Props, children: NativeElement[]) => NativeElement;
  Window: new (options: Props) => NativeWindow;
}
interface RecordEntry {
  widget: NativeElement;
  props: Props;
  children: NativeElement[];
  off?: () => void;
  focusOff?: (() => void)[];
}

const controls: Record<string, string> = {
  'native-demo': 'column', 'n-column': 'column', 'n-row': 'row',
  'n-text': 'text', 'n-button': 'button', 'n-input': 'entry',
  'ticket-desk': 'column', 'ticket-editor': 'column',
  'p': 'text', 'button': 'button', 'input': 'entry',
  'tui-textfield': 'column', 'label': 'text', 'span': 'column', 'select': 'dropdown',
  'div':'column', 'form':'column', 'tui-island':'column', 'h2':'text', 'tui-notification':'column',
};

function text(node: TreeNode): string {
  return node.kind === 'text' ? node.value : node.kind === 'comment' ? '' :
    node.children.map(text).join('');
}
function property(node: TreeNode, key: string) {
  return node.properties.get(key) ?? node.attributes.get(key);
}
function properties(node: TreeNode, kind: string): Props {
  if (kind === 'text') return {text: text(node), ...(node.eventListeners.has('mouseenter') ? {pointerEvents:true} : {}),
    ...(node.name === 'p' ? {wrap: 'word-char', height: 48} : {height: 32}),
    width: 'fill', ...(node.name === 'h2' ? {fontSize: 22} : {})};
  if (kind === 'button') return {text: text(node).trim(), height: 40, width: 160,
    enabled: !property(node, 'disabled')};
  if (kind === 'toggle') {
    const label = String(property(node, 'aria-label') ?? '');
    const hasVisibleLabel = node.parent?.children.some(child => child.name === 'label');
    return {text: hasVisibleLabel ? '' : label, accessibleName: label, checked: node.checked,
      enabled: !property(node, 'disabled'), height: 40, ...(hasVisibleLabel ? {width: 48} : {})};
  }
  if (kind === 'dropdown') {
    const options = node.children.filter(child => child.name === 'option');
    const items = options.flatMap((option, index) => property(option, 'disabled') !== undefined && property(option, 'disabled') !== false ? [] : [{id: String(index), label: text(option).trim()}]);
    const chosen = options.findIndex(option => property(option, 'selected') === true || property(option, 'selected') === '');
    return {items, selectedId: items.some(item => item.id === String(chosen)) ? String(chosen) : null, accessibleName: String(property(node, 'aria-label') ?? ''), enabled: !property(node, 'disabled'), height: 40, width: 'fill'};
  }
  if (kind === 'entry') return {text: String(property(node, 'value') ?? ''),
    accessibleName: String(property(node, 'placeholder') ?? ''), height: 40};
  return {gap: Number(property(node, 'gap') ?? (node.name === 'form' ? 10 : 0)), padding: Number(property(node, 'padding') ?? (node.name === 'tui-island' ? 20 : 0)),
    align: 'stretch'};
}

export class Scene {
  private readonly live = new Map<TreeNode, RecordEntry>();
  private closed = false;
  private readonly shortcuts: (() => void)[] = [];
  readonly window: NativeWindow;
  constructor(private readonly gui: Gui, private readonly renderer: TreeRenderer,
    private readonly request: () => void, onClose: () => void, options: Props) {
    this.window = new gui.Window({...options, onEvent(event: {type: string}) {
      if (event.type === 'close') onClose();
    }});
  }
  private sync(node: TreeNode, seen: Set<TreeNode>): NativeElement {
    const kind = node === this.renderer.host ? 'column' : node.name === 'div' && node.classList.contains('make-row') ? 'row' :
      node.kind === 'text' ? 'text' : node.name === 'input' && property(node, 'type') === 'checkbox' ? 'toggle' : controls[node.name];
    if (!kind) throw Error('Unsupported native element ' + node.name);
    let visible = node.children.filter(n => n.kind !== 'comment' && (n.kind !== 'text' || n.value.trim()));
    if (node.name === 'tui-textfield') {
      visible = [...visible.filter(n => n.name === 'label'), ...visible.filter(n => n.name !== 'label')];
    }
    const children = kind === 'column' || kind === 'row' ? visible.map(n => this.sync(n, seen)) : [];
    const props = properties(node, kind);
    let entry = this.live.get(node);
    if (!entry) {
      const widget = new this.gui.Element(kind, props, children);
      const record: RecordEntry = {widget, props, children};
      if (kind === 'button') record.off = widget.on('activate', () => {
        if (!this.closed && !property(node, 'disabled')) this.renderer.emit(node, 'click');
        this.request();
      });
      if (kind === 'toggle') record.off = widget.on('change', event => {
        if (this.closed || property(node, 'disabled')) return;
        node.checked = event.checked;
        record.props.checked = event.checked;
        this.renderer.emit(node, 'change', {target: node});
        this.request();
      });
      if (kind === 'dropdown') record.off = widget.on('change', event => {
        if (this.closed || property(node, 'disabled')) return;
        const selected = Number(event.selectedId);
        const options = node.children.filter(child => child.name === 'option');
        if (!Number.isInteger(selected) || selected < 0 || selected >= options.length || (property(options[selected], 'disabled') !== undefined && property(options[selected], 'disabled') !== false)) return;
        options.forEach((option, index) => option.properties.set('selected', index === selected));

        node.value = String(property(options[selected], 'value') ?? text(options[selected]));
        record.props.selectedId = event.selectedId;
        this.renderer.emit(node, 'input', {target: node});
        this.renderer.emit(node, 'change', {target: node});
        this.request();
      });
      if (kind === 'entry') record.off = widget.on('input', event => {
        if (this.closed) return;
        record.props.text = event.text;
        node.value = event.text;
        this.renderer.emit(node, 'input', {target: node});
        this.request();
      });
      if (['button', 'entry', 'toggle', 'dropdown'].includes(kind)) {
        node.focusNative = widget.focus ? () => widget.focus!() : null;
        record.focusOff = [widget.on('focus', () => { this.renderer.focus(node); this.request(); }),
          widget.on('blur', () => { if (this.renderer.document.activeElement === node) this.renderer.focus(null); this.request(); })];
      }
      if (kind === 'text' && node.eventListeners.has('mouseenter')) {
        record.focusOff = [widget.on('pointerenter', () => { this.renderer.emit(node, 'mouseenter', {target:node}); this.request(); }),
          widget.on('pointerleave', () => { this.renderer.emit(node, 'mouseleave', {target:node}); this.request(); })];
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
      const previousChildren = entry.children;
      if (children.length !== previousChildren.length || children.some((child, i) => child !== previousChildren[i])) {
        entry.widget.setChildren(children);
      }
      entry.props = props;
      entry.children = children;
    }
    seen.add(node);
    return entry.widget;
  }
  commit() {
    if (this.closed) return;
    const seen = new Set<TreeNode>();
    const root = this.sync(this.renderer.host, seen);
    for (const [node, record] of this.live) {
      if (seen.has(node)) continue;
      record.off?.(); record.focusOff?.forEach(off => off()); node.focusNative = null;
      record.widget.dispose();
      this.live.delete(node);
    }
    return root;
  }
  open() {
    const root = this.commit();
    if (!root) throw Error('Scene closed');
    this.window.setRoot(root).open();
  }
  addShortcut(keyval: number, modifiers: number, callback: () => void) {
    this.shortcuts.push(this.window.addShortcut(keyval, modifiers, callback));
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const off of this.shortcuts) off();
    for (const [node, record] of this.live) { record.off?.(); record.focusOff?.forEach(off => off()); node.focusNative = null; }
    this.live.clear();
    this.window.dispose();
  }
}
