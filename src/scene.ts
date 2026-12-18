import type { TreeNode, TreeRenderer } from './tree.js';

type Props = Record<string, unknown>;
export interface NativeElement {
  update(props: Props): void;
  setChildren(children: NativeElement[]): void;
  on(event: string, callback: (event: {text: string}) => void): () => void;
  dispose(): void;
}
export interface NativeWindow {
  setRoot(root: NativeElement): NativeWindow;
  open(): void;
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
}

const controls: Record<string, string> = {
  'native-demo': 'column', 'n-column': 'column', 'n-row': 'row',
  'n-text': 'text', 'n-button': 'button', 'n-input': 'entry',
  'ticket-desk': 'column', 'ticket-editor': 'column',
  'p': 'text', 'button': 'button', 'input': 'entry',
};

function text(node: TreeNode): string {
  return node.kind === 'text' ? node.value : node.kind === 'comment' ? '' :
    node.children.map(text).join('');
}
function property(node: TreeNode, key: string) {
  return node.properties.get(key) ?? node.attributes.get(key);
}
function properties(node: TreeNode, kind: string): Props {
  if (kind === 'text') return {text: text(node), height: 32, width: 'fill'};
  if (kind === 'button') return {text: text(node), height: 40, width: 160,
    enabled: !property(node, 'disabled')};
  if (kind === 'entry') return {text: String(property(node, 'value') ?? ''),
    accessibleName: String(property(node, 'placeholder') ?? ''), height: 40};
  return {gap: Number(property(node, 'gap') ?? 0), padding: Number(property(node, 'padding') ?? 0),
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
    const kind = node === this.renderer.host ? 'column' :
      node.kind === 'text' ? 'text' : controls[node.name];
    if (!kind) throw Error('Unsupported native element ' + node.name);
    const children = kind === 'column' || kind === 'row'
      ? node.children.filter(n => n.kind !== 'comment' && (n.kind !== 'text' || n.value.trim()))
        .map(n => this.sync(n, seen)) : [];
    const props = properties(node, kind);
    let entry = this.live.get(node);
    if (!entry) {
      const widget = new this.gui.Element(kind, props, children);
      const record: RecordEntry = {widget, props, children};
      if (kind === 'button') record.off = widget.on('activate', () => {
        if (!this.closed && !property(node, 'disabled')) this.renderer.emit(node, 'click');
        this.request();
      });
      if (kind === 'entry') record.off = widget.on('input', event => {
        if (this.closed) return;
        record.props.text = event.text;
        this.renderer.emit(node, 'input', {target: {value: event.text}});
        this.request();
      });
      this.live.set(node, record);
      entry = record;
    } else {
      const patch: Props = {};
      for (const key of Object.keys(props)) if (props[key] !== entry.props[key]) patch[key] = props[key];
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
      record.off?.();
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
    for (const record of this.live.values()) record.off?.();
    this.live.clear();
    this.window.dispose();
  }
}
