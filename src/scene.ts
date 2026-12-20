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
  capabilities?: { controlAppearance?: boolean };
}
interface RecordEntry {
  kind: string;
  widget: NativeElement;
  props: Props;
  children: NativeElement[];
  off?: () => void;
  focusOff?: (() => void)[];
}

function cssProperties(style: Map<string, string>, kind: string, diagnostics: Set<string>, supportsAppearance: boolean): Props {
  const props: Props = {};
  const appearance: Props = {};
  const length = (value: string): number | undefined => {
    if (value === '0') return 0;
    const match = /^(\d+(?:\.\d+)?|\.\d+)(px|rem)$/.exec(value);
    return match ? Number(match[1]) * (match[2] === 'rem' ? 16 : 1) : undefined;
  };
  const color = (value: string): string | undefined => {
    if (/^#[\da-fA-F]{6}(?:[\da-fA-F]{2})?$/.test(value)) return value;
    if (/^#[\da-fA-F]{3,4}$/.test(value)) return '#' + value.slice(1).split('').map(c => c+c).join('');
    if (value === 'transparent') return '#00000000';
    const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*(\d*\.?\d+))?\s*\)$/.exec(value);
    if (rgb) {
      const bytes = rgb.slice(1,4).map(Number);
      if (bytes.some(byte => byte > 255) || Number(rgb[4] ?? 1) > 1) return undefined;
      if (rgb[4] !== undefined) bytes.push(Math.round(Number(rgb[4]) * 255));
      return '#' + bytes.map(byte => byte.toString(16).padStart(2,'0')).join('');
    }
  };
  const lengths: Record<string, string> = {'width':'width','height':'height','inline-size':'width','block-size':'height','min-width':'minWidth','min-height':'minHeight',
    'max-width':'maxWidth','max-height':'maxHeight','padding':'padding','gap':'gap','border-width':'borderWidth','border-radius':'radius',
    'font-size':'fontSize','line-height':'lineHeight'};
  const colors: Record<string, string> = {'color':'color','background-color':'background','background':'background','border-color':'borderColor'};
  const passive = ['column','row','stack','text'].includes(kind);
  for (const [name, value] of style) {
    if (name.startsWith('--')) continue;
    if (name in lengths) {
      const key = lengths[name];
      if (!passive && ['borderWidth','radius','fontSize','lineHeight'].includes(key)) {
        const numeric = length(value);
        if (supportsAppearance && key !== 'lineHeight' && numeric !== undefined) appearance[key] = numeric;
        else diagnostics.add('Native control styling unavailable: ' + name);
        continue;
      }
      if (kind !== 'text' && ['fontSize','lineHeight'].includes(key)) continue;
      const numeric = length(value);
      if (numeric !== undefined) props[key] = numeric;
      else if (['height','width'].includes(key) && (value === 'auto' || value === '100%')) props[key] = value === '100%' ? 'fill' : 'auto';
      else if (name === 'padding') {
        const parts = value.split(/\s+/).map(length);
        if (parts.length >= 2 && parts.length <= 4 && parts.every(part => part !== undefined)) props.padding = [parts[0],parts[1],parts[2] ?? parts[0],parts[3] ?? parts[1]];
        else diagnostics.add('Unsupported CSS value: ' + name + ': ' + value);
      } else diagnostics.add('Unsupported CSS value: ' + name + ': ' + value);
    } else if (name in colors) {
      if (name === 'color' && passive && kind !== 'text') continue;
      const parsed = color(value === 'currentColor' ? style.get('color') ?? '#000000' : value);
      if (!passive) {
        if (supportsAppearance && parsed) appearance[colors[name]] = parsed;
        else diagnostics.add('Native control styling unavailable: ' + name);
      } else if (parsed) props[colors[name]] = parsed;
      else diagnostics.add('Unsupported CSS color: ' + value);
    } else if (name === 'font-family' && kind === 'text') props.fontFamily = value.split(',')[0].replace(/['"]/g,'').trim();
    else if (name === 'font-weight' && /^(normal|bold|[1-9]00)$/.test(value)) {
      const weight = value === 'normal' ? 400 : value === 'bold' ? 700 : Number(value);
      if (kind === 'text') props.fontWeight = weight;
      else if (!passive && supportsAppearance) appearance.fontWeight = weight;
    }
    else if (name === 'text-align' && kind === 'text' && /^(left|right|start|end|center)$/.test(value)) props.textAlign = value === 'left' ? 'start' : value === 'right' ? 'end' : value;
    else if (name === 'display' && ['block','flex','inline','inline-flex','none'].includes(value)) continue;
    else if (name === 'flex-direction' && ['row','column'].includes(value)) continue;
    else if (name === 'align-items' && ['start','center','end','stretch','flex-start','flex-end'].includes(value)) props.align = value.replace('flex-', '');
    else if (name === 'justify-content' && ['start','center','end','flex-start','flex-end'].includes(value)) props.justify = value.replace('flex-', '');
    else if (name === 'overflow' && (value === 'scroll' || value === 'auto' || value === 'hidden')) {
      if (kind === 'row' || kind === 'column' || kind === 'stack') { props.clip = true; props.scroll = value !== 'hidden'; }
      else diagnostics.add('Unsupported CSS overflow on ' + kind);
    }
    else if (!['font-family','font-weight','text-align'].includes(name)) diagnostics.add('Unsupported native CSS property: ' + name);
  }
  if (!passive && supportsAppearance) props.appearance = Object.keys(appearance).length ? appearance : null;
  return props;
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
  private sync(node: TreeNode, seen: Set<TreeNode>, parentStyle = new Map<string, string>()): NativeElement {
    const style = this.renderer.css.compute(node, parentStyle);
    let kind = node === this.renderer.host ? 'column' : node.name === 'div' && node.classList.contains('make-row') ? 'row' :
      node.kind === 'text' ? 'text' : node.name === 'input' && property(node, 'type') === 'checkbox' ? 'toggle' :
      controls[node.name] ?? (node.name.includes('-') || ['section','article','main','header','footer','aside','nav','ul','ol','li'].includes(node.name) ? 'column' :
        ['h1','h3','h4','h5','h6','strong','em','small'].includes(node.name) ? 'text' : undefined);
    if (!kind) throw Error('Unsupported native element ' + node.name);
    let entry = this.live.get(node);
    if (kind === 'column' || kind === 'row') {
      const nativeSelectField = node.children.some(child => child.name === 'select');
      if (nativeSelectField && kind === 'column') {
        if (style.get('display') === 'flex') this.renderer.css.diagnostics.add('Native select field uses a stacked label and control');
      } else if (style.get('display') === 'flex' || style.get('display') === 'inline-flex') kind = style.get('flex-direction') === 'column' ? 'column' : 'row';
      if (entry && entry.kind !== kind) {
        this.renderer.css.diagnostics.add('Changing native container direction after attachment is unsupported');
        kind = entry.kind;
      }
    }
    let visible = node.children.filter(n => n.kind !== 'comment' && (n.kind !== 'text' || n.value.trim()));
    if (this.renderer.css.enabled) visible = visible.filter(child => this.renderer.css.compute(child, style).get('display') !== 'none');
    if (node.name === 'tui-textfield') {
      const picker = visible.some(child => child.name === 'select');
      if (picker) {
        // Native select includes its own decoration and popup. Keep the
        // projected label and control, omitting redundant web decoration.
        visible = visible.filter(child => child.name === 'label' || child.name === 'select');
      }
      visible = [...visible.filter(n => n.name === 'label'), ...visible.filter(n => n.name !== 'label')];
    }
    const children = kind === 'column' || kind === 'row' ? visible.map(n => this.sync(n, seen, style)) : [];
    const props = {...properties(node, kind), ...cssProperties(style, kind, this.renderer.css.diagnostics, this.gui.capabilities?.controlAppearance === true)};
    if (!entry) {
      const widget = new this.gui.Element(kind, props, children);
      const record: RecordEntry = {kind, widget, props, children};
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
      const defaults: Props = {background:'#00000000',color:'#000000',borderColor:'#000000',borderWidth:0,radius:0,
        fontFamily:'sans',fontSize:16,fontWeight:400,lineHeight:19.2,textAlign:'start',width:'auto',height:'auto',
        minWidth:0,minHeight:0,maxWidth:1048576,maxHeight:1048576,padding:0,gap:0,align:'stretch',justify:'start',clip:false,scroll:false,appearance:null};
      for (const key of new Set([...Object.keys(props), ...Object.keys(entry.props)])) {
        const value = key in props ? props[key] : defaults[key];
        if ((Array.isArray(value) || key === 'appearance') && JSON.stringify(value) === JSON.stringify(entry.props[key])) continue;
        if (value !== entry.props[key]) patch[key] = value;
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
