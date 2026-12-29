import type {TreeNode, TreeRenderer} from '../src/tree.js';
import type {NativeElement, ScenePresentation} from '../src/scene.js';
import type {StyleEngine} from './css.js';

function visible(css:StyleEngine, node:TreeNode) {
  const style = css.computed(node);
  return style.get('display') !== 'none' && style.get('visibility') !== 'hidden';
}

function direction(css:StyleEngine, node:TreeNode, kind:string) {
  if (kind !== 'column') return kind;
  const style=css.computed(node);
  if (['flex','inline-flex'].includes(style.get('display') || '')) {
    return style.get('flex-direction')?.startsWith('column') ? 'column' : 'row';
  }
  const cells=node.children.filter(c=>c.kind==='element');
  if (cells.length > 1 && cells.some(c=>c.name==='input' && c.getAttribute('type')==='checkbox') &&
      cells.every(c=>['input','label','span','button'].includes(c.name))) return 'row';
  if (cells.length > 1 && cells.every(c=>css.computed(c).get('display')==='inline')) return 'row';
  return kind;
}

function translucent(color:unknown, opacity:number) {
  const hex = String(color);
  if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) throw Error('Unsupported native opacity color ' + hex);
  const alpha = Math.round(opacity * parseInt(hex.slice(7) || 'ff', 16));
  return hex.slice(0,7) + alpha.toString(16).padStart(2,'0');
}

function appearance(css:StyleEngine,node:TreeNode,kind:string,props:Record<string,unknown>) {
  const s=css.computed(node);
  const px=(key:string)=>{
    const raw=s.get(key);
    const round=(value:number)=>Math.min(2000,Math.max(key==='font-size' && value>0 ? 1 : 0, Math.round(value)));
    if (raw && /^(?:0|\d+(?:\.\d+)?px)$/.test(raw)) return round(parseFloat(raw));
    if (raw && /^(?:\d+\.?\d*|\.\d+)rem$/.test(raw)) {
      let root=node;
      while(root.parent) root=root.parent;
      const base=css.computed(root).get('font-size')||'';
      const size=/^\d+(?:\.\d+)?px$/.test(base)?parseFloat(base):16;
      return round(parseFloat(raw)*size);
    }
    return undefined;
  };
  if (kind==='column'||kind==='row') {
    const flex=['flex','inline-flex'].includes(s.get('display')||'');
    props.gap=px('gap') ?? (flex?0:kind==='row'?8:4);
    props.padding=px('padding') ?? (!node.parent?24:0);
    const bg=s.get('background-color') || s.get('background');
    props.background=bg && /^#[0-9a-f]{6}$/i.test(bg)?bg:'#00000000';
  }
  if (kind==='text') {
    const size=px('font-size') ?? Number(props.fontSize || 16);
    // GTK text metrics must be positive. Keep the caption for accessibility
    // and its CSS box for layout while suppressing glyphs at font-size: 0.
    props.fontSize=Math.max(1,size);
    props.height=px('height') ?? Math.max(Number(props.height || 0),Math.ceil(size*1.3));
    const color=s.get('color'), bg=s.get('background-color') || s.get('background');
    props.color=color && /^#[0-9a-f]{6}$/i.test(color) ? color : props.color ?? '#000000';
    props.background=bg && /^#[0-9a-f]{6}$/i.test(bg) ? bg : props.background ?? '#00000000';
    const align = s.get('text-align') ?? props.textAlign;
    props.textAlign = align==='right'||align==='end' ? 'end' : align==='center' ? 'center' : 'start';
    props.lineHeight=Math.max(1,Math.ceil(size*1.2));
    if (size===0) props.color='#00000000';
  }
  if (kind==='row'||kind==='column'||kind==='text') props.pointerEvents=true;
  if (!node.properties.has('native:animation')) return;
  const opacity = Number(node.properties.get('native:animation-opacity') ?? (s.get('opacity') || '1'));
  if (opacity !== 1) {
    if (kind !== 'text' || !(opacity >= 0 && opacity <= 1)) throw Error('Unsupported native opacity on ' + kind);
    props.color = translucent(props.color,opacity);
    props.background = translucent(props.background,opacity);
  }
}

interface Pointer {button:number; x:number; y:number; modifiers?:number}
type Subscribe=(type:string, handler:(e:any)=>void)=>void;

// Scene leaves expose pointer events. Buttons and entries retain their
// separate semantic activation route, so a press cannot submit twice.
function wirePointer(renderer:TreeRenderer,node:TreeNode,on:Subscribe,request:()=>void,
    widget:NativeElement, scene:boolean) {
  let pressed=false;
  let previous:{x:number;y:number;at:number}|null=null;
  // Scene text nodes have their own geometry. Input belongs to the
  // enclosing element, including after Angular moves the text.
  const element = () => node.kind === 'text' ? node.parent : node;
  function hover(value:boolean) {
    for(let el:TreeNode|null=node;el;el=el.parent)el.properties.set('native:hover',value);
    request();
  }
  if (scene) {
    on('pointerenter',()=>hover(true));
    on('pointerleave',()=>{pressed=false;previous=null;hover(false);});
  }
  function mouse(event:Pointer, name:'mousedown'|'mouseup') {
    const target = element();
    if (!target || target.disabled || !renderer.observes(target,name) || ![1,2,3].includes(event.button)) return;
    const state = event.modifiers ?? 0;
    // Control positions are local. Scene coordinates already include the
    // window-relative layout and scroll offsets.
    const bounds = scene ? undefined : widget.bounds;
    const mask = (state & 256 ? 1 : 0) | (state & 512 ? 4 : 0) | (state & 1024 ? 2 : 0);
    const changed = [0,1,4,2][event.button];
    renderer.emit(target,name,{
      button:event.button-1, buttons:name==='mousedown' ? mask | changed : mask & ~changed,
      clientX:event.x + (bounds?.x ?? 0), clientY:event.y + (bounds?.y ?? 0),
      shiftKey:!!(state&1), ctrlKey:!!(state&4), altKey:!!(state&8), metaKey:!!(state&0x14000000),
      bubbles:true, cancelable:true,
    });
    request();
  }
  on('pointerdown',(event:Pointer)=>{
    pressed=scene && event.button===1;
    mouse(event,'mousedown');
  });
  on('pointerup',(event:Pointer)=>{
    mouse(event,'mouseup');
    const target = element();
    if(!pressed || event.button!==1 || !node.isConnected || !target || target.disabled)return;
    pressed=false;
    const now=Date.now();
    const second=previous && now>=previous.at && now-previous.at<=400 &&
      Math.abs(event.x-previous.x)<=4 && Math.abs(event.y-previous.y)<=4;
    previous=second ? null : {at:now,x:event.x,y:event.y};
    const detail={button:0,clientX:event.x,clientY:event.y,detail:second?2:1};
    renderer.emit(target,'click',detail);
    if(second && target.isConnected)renderer.emit(target,'dblclick',{...detail});
    request();
  });
}


export function createPresentation(css: StyleEngine): ScenePresentation {
  const issued = new Set<string>();
  return {
    beginFrame: () => css.beginFrame(),
    endFrame() {
      css.endFrame();
      for (const message of css.diagnostics) {
        if (!issued.has(message)) console.warn(message);
        issued.add(message);
      }
    },
    kind: (node, fallback) => node.name === 'a' ? 'button' : direction(css, node, fallback()),
    visible: node => visible(css, node),
    style: (node, kind, props) => appearance(css, node, kind, props),
    subscribe(node, kind, on, renderer, request, widget) {
      const scene = ['text','column','row'].includes(kind);
      if (scene || ['button','entry','password','toggle','textview','dropdown'].includes(kind)) {
        wirePointer(renderer,node,on,request,widget,scene);
      }
    },
  };
}
