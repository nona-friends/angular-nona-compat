// Run the emitted bundle in a fresh process without any browser globals.
// Only the output device is a test double. Native input is exercised separately.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

let win, app;
const nodes=new Set();
class Element {
  constructor(kind,props,children){
    this.kind=kind;this.props={...props};this.children=children;this.events=new Map();nodes.add(this);
    if(props.scroll){
      this.viewport={scrollX:0,scrollY:0,viewportWidth:640,viewportHeight:640,maxScrollX:0,maxScrollY:1200};
      this.bounds={x:0,y:0,width:640,height:640};
      this.offsets=[];
    } else if(process.argv[2]==='lookup') {
      // Fixed layout inputs. Distinguish the requested container from
      // either native control so a second focus scroll fails the test.
      this.bounds={x:10,y:kind==='entry'?1700:900,width:130,height:80};
    }
  }
  scrollTo(x,y){
    const dy=this.viewport.scrollY-y;
    for(const node of flatten(this).slice(1)) node.bounds.y+=dy;
    this.offsets.push(y);
    this.viewport={...this.viewport,scrollX:x,scrollY:y};
    this.events.get('viewportchange')?.({viewport:this.viewport});
  }
  update(p){Object.assign(this.props,p);}
  setChildren(c){this.children=c;}
  on(name,fn){this.events.set(name,fn);return ()=>this.events.delete(name);}
  focus(){this.events.get('focus')?.({});}
  dispose(){nodes.delete(this);this.events.clear();}
}
class Window {
  constructor(o){this.opts=o;win=this;}
  setRoot(root){this.root=root;return this;}
  open(){}
  dispose(){this.closed=true;}
}
const errors=[];
const diagnostics=[];
const marks=new Set();
const builtins=new Set(['node:events','node:stream','node:buffer','node:path','node:url','node:util']);
const usedBuiltins=new Set();
const ctx={AbortController,AbortSignal,process:{getBuiltinModule(name){
  if(process.argv[2]==='builtins' && builtins.has(name)){
    usedBuiltins.add(name);
    return process.getBuiltinModule(name);
  }
  assert.equal(name,'nona:gui');
  return {Window,Element,ready:o=>{app=o;}};
}},
  console:{...console,warn:m=>diagnostics.push(m),error:(...args)=>{errors.push(args.join(' '));console.error(...args);}},setTimeout,clearTimeout,setInterval,clearInterval,queueMicrotask,
  performance:{now:()=>performance.now(),mark:name=>marks.add(name),measure(){}},
};
const flatten=n=>n?[n,...n.children.flatMap(flatten)]:[];
const all=kind=>flatten(win?.root).filter(n=>n.kind===kind);
const captions=()=>all('text').map(n=>n.props.text);
const button=name=>all('button').find(n=>n.props.text===name);
const flush=()=>['zone','close-error','animations'].includes(process.argv[2]) ? app.frameApplied() : app.applied();
async function until(test){
  const start=performance.now();
  while(!test()){
    if(errors.length)throw Error(errors[0]);
    if(performance.now()-start>4000)throw Error('Timed out: '+test+' win='+!!win+' app='+!!app+' '+JSON.stringify(flatten(win?.root).map(x=>[x.kind,x.props.text])));
    await new Promise(r=>setImmediate(r));
  }
  if(app)await flush();
}
async function emit(el,event,detail={}){
  {
    if(event==='over')event='pointerenter';
    if(event==='out')event='pointerleave';
    if(event==='dblclick'){
      const point={button:1,x:43,y:62};
      for(let i=0;i<2;i++){
        await emit(el,'pointerdown',point);
        await emit(el,'pointerup',point);
      }
      return;
    }
  }
  assert.ok(el?.events.has(event),'No listener '+event+' on '+el?.kind);
  el.events.get(event)(detail);
  await flush();
}
const packaged=process.argv[2]==='target' && process.argv.includes('--destroy');
if(process.argv[2]==='target'){
  ctx.process.env=packaged ? {APPIMAGE:'',SNAP:'synthetic',SNAP_NAME:'bitwarden-beta',container:'flatpak'} : {};
}
ctx.rejectBootstrap=process.argv[2]==='reject';
ctx.failClose=process.argv[2]==='close-error';
let source=readFileSync('application.js','utf8');
let selections=0,owners=0;
if(process.argv[2]==='guards'){
  const ffi="import {define} from 'nona:ffi'";
  assert.ok(source.includes(ffi));
  source=source.replace(ffi,'');
  // Model only the native output boundary. The X11 job checks actual
  // selection ranges, replacement typing and the identity of the field.
  const fields=()=>Array.from(app.renderer.host.querySelectorAll('input'));
  const api={
    gtk_window_get_toplevels:()=>[win],
    g_list_model_get_n_items:items=>items.length,
    g_list_model_get_item:(items,index)=>{ owners++;return items[index]; },
    g_object_unref:owner=>{ assert.equal(owner,win);owners--; },
    gtk_window_get_focus:owner=>{ assert.equal(owner,win);return app.renderer.document.activeElement; },
    gtk_text_get_type:()=>'text',
    gtk_entry_get_type:()=>'entry',
    gtk_widget_get_ancestor:node=>node,
    gtk_widget_get_last_child:node=>node===win?fields().at(-1):null,
    gtk_widget_get_prev_sibling:node=>fields()[fields().indexOf(node)-1],
    g_type_check_instance_is_a:(node,type)=>node.name==='input' && ['entry','text'].includes(type),
    gtk_text_get_visibility:node=>node.getAttribute('type')!=='password',
    gtk_editable_select_region:(node,start,end)=>{
      assert.equal(node,app.instance.input);
      assert.deepEqual([start,end],[0,-1]);
      selections++;
    },
  };
  ctx.define=(_lib,name)=>{ assert.ok(Object.hasOwn(api,name),name);return api[name]; };
}
runInNewContext(source,ctx,{filename:'application.js'});
await until(()=>ctx.rejectBootstrap ? ctx.rejected : !!app);
assert.equal('window' in ctx,false);
assert.equal('document' in ctx,false);
assert.equal('shell' in ctx,false);
assert.equal('ipc' in ctx,false);
assert.equal('MutationObserver' in ctx,false);
if(['module','major','styles','lookup','media','target','query','builtins','guards'].includes(process.argv[2])){
  assert.equal(typeof ctx.Zone,'undefined');
  assert.equal(marks.has('Zone'),false);
} else {
  assert.equal(typeof ctx.Zone,'function');
  // The locked ESM versions mark each patch only when it is installed.
  const active=[...marks].filter(name=>name.startsWith('Zone:')).sort();
  assert.deepEqual(active,['Zone:ZoneAwarePromise','Zone:queueMicrotask','Zone:timers','Zone:toString','Zone:util']);
  assert.equal('EventTarget' in ctx,false);
  assert.equal('XMLHttpRequest' in ctx,false);
}
if(ctx.rejectBootstrap){
  assert.match(ctx.rejected,/requires one declared AOT bootstrap component/);
  assert.ok(!win && !app);
  console.log('PASS interval cleanup after early module rejection');
} else if(ctx.failClose){
  assert.throws(()=>app.close(),/Close failure/);
  assert.ok(win.closed);
  console.log('PASS interval cleanup despite failing application destroy hook');
} else if(process.argv[2]==='lookup'){
  const page=app.instance;
  const tree=app.renderer;
  const root=win.root;
  assert.ok(root.props.scroll);
  const moved=root.events.get('viewportchange');
  moved({viewport:root.viewport});
  assert.equal(page.scrolls(),0,'Initial extent is not a scroll');
  assert.equal(page.first(),'1');
  const first=page.find('duplicate');
  assert.equal(page.find(''),null);
  page.rows.set([2,1]);
  await until(()=>page.first()==='2');
  assert.notEqual(page.find('duplicate'),first);
  page.rows.set([1]);
  await until(()=>page.first()==='1');
  assert.equal(page.find('duplicate'),first);
  let previous;
  for (let i=0;i<2;i++){
    await emit(button('Add field'),'activate');
    await until(()=>captions().includes('Focused'));
    const entry=page.find('строка');
    assert.ok(entry && entry.isConnected && entry===tree.document.activeElement);
    assert.equal(button('Disabled').props.enabled,false);
    assert.equal(button('Remove field').props.enabled,true);
    await emit(button('Disabled'),'activate');
    assert.equal(page.unexpected(),false);
    assert.equal(page.state(),'Focused');
    assert.equal(tree.document.activeElement,entry);
    const row=page.find('section');
    assert.equal(row.querySelector('input:not([type="hidden"]),button:not([disabled])'),entry);
    assert.equal(row.querySelector('input:not([type="hidden"]),button').name,'button');
    assert.equal(row.querySelector('#section'),null,'Query must exclude the root itself');
    assert.throws(()=>row.querySelector(':unimplemented'),/Unsupported native query selector/);
    assert.throws(()=>row.scrollIntoView({behavior:'smooth'}),/scrollIntoView/);
    assert.equal(root.viewport.scrollY,620);
    assert.equal(page.offset,620,'Angular ViewportScroller reads the committed offset');
    assert.equal(root.offsets.length,1,'Focus must preserve the centered row');
    assert.equal(page.scrolls(),2*i+1);
    moved({viewport:root.viewport});
    assert.equal(page.scrolls(),2*i+1,'Repeated geometry must not notify');
    const surface=all('column').find(n=>n.children.includes(button('Disabled')));
    assert.ok(surface);
    assert.equal(surface.props.background,'#adebce');
    assert.ok(row.classList.contains('tw-transition-colors'));
    page.clear();
    await flush();
    assert.equal(surface.props.background,'#00000000');
    assert.equal(row.classList.contains('tw-transition-colors'),false);
    page.nearest();
    await flush();
    assert.equal(root.offsets.length,1,'Visible row should stay put');
    assert.equal(page.locked(),false);
    assert.ok(captions().includes('Unlocked'));
    if (i) page.lock(); else await emit(button('Toggle lock'),'activate');
    await flush();
    assert.ok(page.locked() && captions().includes('Locked') && !captions().includes('Unlocked'));
    page.lock();
    for (const y of [725,420,621]) {
      root.scrollTo(0,y);
      assert.equal(root.viewport.scrollY,620,'Preserve the nonzero position while locked');
      assert.equal(page.offset,620);
      assert.equal(page.scrolls(),2*i+1,'No transient offset delivered to the application');
    }
    if (i) page.unlock(); else await emit(button('Toggle lock'),'activate');
    await flush();
    assert.ok(!page.locked() && captions().includes('Unlocked') && !captions().includes('Locked'));
    assert.equal(tree.document.activeElement,entry);
    assert.equal(page.find('строка'),entry);
    console.log('PASS original scroll strategy, retained focus and CSS-only redraw');
    assert.notEqual(entry,previous);
    assert.equal(tree.document.childrenChanged,undefined);
    previous=entry;
    await emit(button('Remove field'),'activate');
    await until(()=>captions().includes('Removed') && !page.find('строка'));
    assert.equal(entry.isConnected,false);
    root.scrollTo(0,0);
    root.offsets.length=0;
    assert.equal(page.scrolls(),2*i+2);
    await emit(button('Check missing'),'activate');
    await until(()=>captions().includes('Missing'));
    assert.equal(tree.document.childrenChanged,undefined);
  }
  console.log('PASS original waitForElement and revealSettingsRow, centered highlight, control focus and removal');
  page.revealPlain();
  await flush();
  assert.equal(tree.document.activeElement,first);
  assert.equal(first.getAttribute('tabindex'),'-1');
  assert.equal(first.eventListeners.get('blur')?.size,1);
  button('Add field').focus();
  await flush();
  assert.equal(first.hasAttribute('tabindex'),false);
  assert.equal(first.eventListeners.has('blur'),false);
  page.clear();
  await flush();
  first.scrollIntoView({block:'nearest'});
  first.setAttribute('tabindex','-1');
  first.focus({preventScroll:true});
  const latest=tree.host.children.find(n=>n.name==='button' && n.textContent==='Remove field');
  assert.ok(latest);
  latest.focus();
  await flush();
  assert.equal(tree.document.activeElement,latest,'Last explicit focus should win');
  first.removeAttribute('tabindex');
  assert.equal(page.find('panel'),tree.host.querySelector('[tabindex]'));
  page.find('panel').focus({preventScroll:true});
  await flush();
  assert.equal(tree.document.activeElement,page.find('panel'));
  page.find('inline').scrollIntoView({block:'start'});
  await flush();
  assert.equal(page.offset,900,'Inline target reveals the containing text widget');
  const finalScrolls=page.scrolls();
  assert.equal(finalScrolls,6);
  console.log('PASS plain row canvas focus and one-shot blur cleanup');
  const container=tree.createElement('div');
  const child=tree.createElement('span');
  const stop=page.monitor();
  tree.appendChild(container,child);
  await Promise.resolve();
  assert.equal(page.notifications,0,'Detached subtree');
  tree.appendChild(tree.host,container);
  tree.removeChild(container,child);
  tree.appendChild(container,child);
  await Promise.resolve();
  assert.equal(page.notifications,1,'One structural batch');
  tree.setProperty(child,'id','original');
  assert.equal(page.find('original'),child);
  tree.setAttribute(child,'id','renamed');
  assert.equal(page.find('original'),null);
  assert.equal(page.find('renamed'),child);
  tree.removeAttribute(child,'id');
  assert.equal(page.find('renamed'),null);
  await Promise.resolve();
  assert.equal(page.notifications,1,'Attribute-only updates');
  tree.removeChild(tree.host,container);
  stop();
  await Promise.resolve();
  assert.equal(page.notifications,1,'Pending notification was cancelled');
  for(let i=0;i<100;i++) page.monitor()();
  assert.equal(tree.document.childrenChanged,undefined);
  page.monitor();
  tree.appendChild(tree.host,container);
  if (process.argv.includes('--destroy')) {
    app.app.destroy();
    await Promise.resolve();
    assert.equal(page.notifications,1,'No late delivery after ApplicationRef.destroy');
    assert.equal(tree.document.childrenChanged,undefined);
  }
  app.close();
  await Promise.resolve();
  assert.equal(page.notifications,1);
  assert.equal(ctx.destroyed,1);
  moved({viewport:{scrollX:0,scrollY:900}});
  assert.equal(page.scrolls(),finalScrolls,'No post-close scroll');
  assert.equal(tree.document.childrenChanged,undefined);
  console.log('PASS duplicate ID order, retained nodes, subtree filtering, 100 disconnects and close');
} else if(process.argv[2]==='guards'){
  for(const key of ['Node','Element','HTMLElement','HTMLInputElement','HTMLButtonElement']) {
    assert.equal(key in ctx,false,key);
  }
  const page=app.instance;
  const entry=all('entry')[0], clear=button('Clear');
  assert.ok(entry && clear);
  assert.deepEqual(captions(),['Ready','Neighbor 0','Inactive']);
  const host=app.renderer.host;
  const caption=()=>all('text').find(node=>node.props.text==='Ready');
  const ready=caption();
  function checkTheme(color){
    assert.equal(caption(),ready);
    assert.equal(ready.props.color,color);
    assert.equal(host.classList.contains('shell'),true);
    assert.equal(host.classList.contains('day'),false);
    assert.equal(host.classList.contains('night'),false);
    assert.equal(page.hasShell(),false);
  }
  assert.equal(page.hasDay(),true);
  checkTheme('#176653');
  assert.throws(()=>page.invalid(),/Invalid page class token/);
  assert.equal(page.hasNight(),false,'Validate all arguments before changing the class set');
  assert.equal(page.contrast(true),true);
  assert.equal(page.contrast(true),true);
  await app.frameApplied();
  checkTheme('#522879');
  assert.equal(host.querySelector('html,body'),null);
  assert.equal(host.parentElement,null);
  assert.equal(page.contrast(false),false);
  await app.frameApplied();
  checkTheme('#176653');
  // No Angular event, signal write or change detection request between frames.
  page.reset();
  await app.frameApplied();
  assert.equal(page.hasDay(),false);
  checkTheme('#123456');
  assert.equal(page.night(),true);
  await app.frameApplied();
  checkTheme('#9a3154');
  assert.equal(page.night(),false);
  await app.frameApplied();
  checkTheme('#123456');
  page.day();
  await app.frameApplied();
  checkTheme('#176653');
  assert.equal(all('entry')[0],entry);
  assert.equal(button('Clear'),clear);
  const activate=active=>win.opts.onEvent({type:'activation',active});
  assert.equal(page.nothing(),true);
  assert.equal(page.current(),false);
  activate(true);
  activate(true);
  await until(()=>captions().includes('Active'));
  assert.equal(page.current(),true);
  assert.equal(page.nothing(),true,'An active window can have no focused control');
  assert.equal(page.transitions,1);
  entry.focus();
  // A native edit changes the widget before delivering input. The renderer
  // deliberately avoids writing the same text back over the selection.
  entry.props.text='gen';
  await emit(entry,'input',{text:'gen'});
  await until(()=>captions().includes('Generator / Key generator / Tools'));
  const field=page.input;
  assert.equal(field,app.renderer.document.activeElement);
  assert.equal(page.nothing(),false);
  activate(false);
  activate(false);
  await until(()=>captions().includes('Inactive'));
  assert.equal(page.current(),false);
  assert.equal(page.nothing(),false);
  assert.equal(field,app.renderer.document.activeElement);
  assert.equal(page.transitions,2);
  activate(true);
  await until(()=>captions().includes('Active'));
  assert.equal(field,app.renderer.document.activeElement);
  assert.equal(entry.props.text,'gen');
  const select=button('Select search');
  select.focus();
  await emit(select,'activate');
  await until(()=>selections===1);
  assert.equal(app.renderer.document.activeElement,field);
  await emit(entry,'keydown',{keyval:0xffc3});
  await until(()=>selections===2);
  assert.equal(owners,0);
  assert.throws(()=>field.closest('section').select(),/select\(\)/);
  page.selectSearch();
  clear.focus();
  field.focus();
  await app.frameApplied();
  assert.equal(selections,2,'a later focus request cancels a pending selection');
  page.redirect.set(true);
  await until(()=>all('entry').length===2);
  const other=field.parentElement.querySelector('#alternate');
  select.focus();
  await emit(select,'activate');
  await until(()=>app.renderer.document.activeElement===other);
  assert.equal(selections,2,'a reentrant focus handler must not select a different input');
  const focusNative=field.focusNative;
  field.focusNative=()=>{};
  page.selectSearch();
  await app.frameApplied();
  assert.equal(app.renderer.document.activeElement,other);
  assert.equal(selections,2,'denied focus must not select the previously active field');
  assert.equal(owners,0);
  field.focusNative=focusNative;
  page.redirect.set(false);
  await until(()=>all('entry').length===1);
  field.focus();
  assert.equal(page.inputs,1);
  assert.equal(entry.props.text,'gen');
  assert.ok(field.matches(':scope'));
  assert.ok(field.matches('section[role="group"] > input:is(#search,.another)'));
  assert.equal(field.closest('section, #search'),field);
  assert.equal(field.closest(':scope[role="group"]'),null);
  assert.equal(field.closest('div,section'),field.parentElement);
  assert.throws(()=>field.matches('input, :unsupported'),/Unsupported native query selector/);
  assert.throws(()=>field.closest(''),/Unsupported native query selector/);
  entry.props.text='zzz';
  await emit(entry,'input',{text:'zzz'});
  await until(()=>captions().includes('No matches'));
  assert.equal(page.query(),'zzz');
  await emit(clear,'activate');
  await until(()=>captions().includes('Ready') && entry.props.text==='');
  assert.equal(caption().props.color,'#176653');
  assert.equal(caption().props.background,'#eef4fb','Body tracks focus in application descendants');
  assert.equal(all('entry')[0],entry);
  assert.equal(button('Clear'),clear);
  assert.equal(page.input,field);
  assert.deepEqual([page.inputs,page.reads,page.checks,page.query()],[2,2,1,'']);
  const row=button('Remove row');
  const doc=app.renderer.document;
  const events=[];
  for (const type of ['focus','blur','focusin','focusout']) {
    doc.addEventListener(type,e=>events.push(e.type));
  }
  row.focus();
  assert.deepEqual(events,['focusout','focusin']);
  const removed=doc.activeElement;
  assert.notEqual(removed,field);
  await emit(row,'activate');
  await until(()=>captions().includes('Restored') && !button('Remove row'));
  assert.equal(removed.isConnected,false);
  assert.equal(doc.activeElement,field);
  assert.equal(page.nothing(),false);
  assert.equal(page.current(),true);
  assert.equal(page.transitions,3,'Control changes must not activate the window');
  assert.equal(all('entry')[0],entry);
  app.renderer.setStyle(field,'visibility','hidden');
  assert.equal(page.nothing(),true,'Hidden field before the next native frame');
  app.renderer.removeStyle(field,'visibility');
  assert.equal(page.nothing(),false);
  assert.equal(await page.hideGroup(),true,'CSS-hidden ancestor in afterNextRender');
  await flush();
  assert.equal(all('entry').length,0);
  field.select();
  await app.frameApplied();
  assert.equal(selections,2);
  assert.equal(owners,0);
  console.log('PASS input selection, registration cleanup and hidden field');
  assert.equal(doc.activeElement,null);
  assert.equal(page.hasDay(),true);
  page.hidden.set(false);
  await until(()=>all('entry').length===1);
  for (const root of [true,false]) {
    page.loading(root,true);
    await app.frameApplied();
    assert.equal(all('entry').length,0,'Hidden page ancestor takes priority over host display');
    page.loading(root,false);
    await app.frameApplied();
    assert.equal(all('entry').length,1);
  }
  app.close();
  assert.equal(page.cleaned,true);
  console.log('PASS global page styles before bootstrap, frame updates, host isolation and cleanup');
  activate(false);
  activate(true);
  assert.equal(page.current(),false);
  assert.equal(page.transitions,3);
  assert.equal(doc.defaultView.eventListeners.size,0);
  assert.equal(row.events.size,0);
  console.log('PASS independent window activity, focus loss and restoration after deletion');
  assert.equal(clear.events.size+entry.events.size,0);
  console.log('PASS native input guards, original ranking, text and comment checks, reset without echo');
} else if(process.argv[2]==='animations'){
  assert.equal('Element' in ctx,false);
  assert.equal('HTMLElement' in ctx,false);
  const page=app.instance;
  const control=button('Toggle');
  const sample=()=>all('text').find(node=>node.props.text==='Fade');
  await until(()=>sample()?.props.color==='#12345633' && captions().includes('Ready'));
  const text=sample();
  const frames=[text.props.color], events=[], elapsed=[];
  const midway=process.argv.includes('--close-midway');
  const reverse=process.argv.includes('--reverse');
  let interrupted=0;
  for(const [from,to,end] of [['dim','bright','#123456'],['bright','dim','#12345633']]){
    const started=performance.now();
    await emit(control,'activate');
    events.push('fade start '+from+' '+to+' 240');
    await until(()=>{
      const color=text.props.color;
      if(!/^#123456[0-9a-f]{2}$/i.test(color)) return false;
      const alpha=parseInt(color.slice(-2),16);
      if(reverse && from==='dim') return alpha>=0x65 && alpha<0xc0;
      return alpha>=0x34 && alpha<=0xfe;
    });
    assert.equal(text,sample());
    assert.deepEqual([...page.trace],events);
    frames.push(text.props.color);
    if(midway) break;
    events.push('fade done '+from+' '+to+' 240');
    if(reverse && from==='dim'){
      interrupted=parseInt(text.props.color.slice(-2),16);
      continue;
    }
    if(reverse) assert.ok(parseInt(text.props.color.slice(-2),16)<=interrupted+4, 'Opacity jumped on interruption');
    const n=events.length/2;
    await until(()=>text.props.color===end && captions().includes(to+' 240ms '+n+' / '+n));
    elapsed.push(performance.now()-started);
    assert.equal(control,button('Toggle'));
    assert.equal(text,sample());
    assert.deepEqual([...page.trace],events);
    frames.push(end);
  }
  app.close();
  assert.equal(control.events.size,0);
  const finalColor=text.props.color;
  // Check after the event loop drains so a surviving timer cannot pass silently.
  process.once('beforeExit',()=>{
    assert.equal(text.props.color,finalColor);
    assert.deepEqual([...page.trace],events);
    assert.deepEqual(errors,[]);
    console.log('ANIMATION '+JSON.stringify({events,frames,elapsed}));
  });
} else if(process.argv[2]==='builtins'){
  const util=process.getBuiltinModule('node:util');
  assert.equal(ctx.TextEncoder,util.TextEncoder);
  assert.equal(ctx.TextDecoder,util.TextDecoder);
  assert.equal('require' in ctx,false);
  assert.deepEqual(captions(),['Ready']);
  const control=button('Run');
  await emit(control,'activate');
  const expected='Привет / note.txt / /sample / 1';
  await until(()=>captions().includes(expected));
  assert.equal(app.instance.deliveries,1);
  assert.equal(button('Run'),control);
  assert.deepEqual(usedBuiltins,builtins);
  if(process.argv.includes('--destroy')) app.app.destroy();
  app.close();
  assert.equal(control.events.size,0);
  console.log('PASS shared codecs, emitter identity, stream, buffer, path and URL',expected);
} else if(process.argv[2]==='query'){
  const page=app.instance;
  assert.equal(page.sizing.itemSize,17);
  const row=name=>all('text').find(n=>n.props.text===name);
  const first=row('Row A'), second=row('Row B');
  assert.equal(first.props.height,43);
  assert.equal(second.props.height,43);
  first.bounds={x:10,y:210,width:283,height:43};
  second.bounds={x:10,y:257,width:319,height:43};
  const measure=async (count,size,width)=>{
    await emit(button('Measure'),'activate');
    const text='Rows '+count+' size '+size+' saved 2 width '+width;
    await until(()=>captions().includes(text));
    assert.equal(page.sizing.itemSize,size);
    console.log('PASS',text);
  };
  await measure(2,43,283);
  const saved=page.saved;
  const a=saved[0], b=saved[1];
  const host=app.renderer.host;
  assert.equal(host.querySelectorAll('app-root').length,0);
  assert.equal(host.querySelectorAll('html, body').length,0);
  assert.equal(host.querySelectorAll('cdk-virtual-scroll-viewport > .virtual-scroll-item').length,2);
  const union=host.querySelectorAll('.virtual-scroll-item:last-child, .virtual-scroll-item');
  assert.equal(union.length,2);
  assert.equal(union.item(0),a);
  assert.equal(union.item(1),b);
  assert.ok(Object.isFrozen(union));
  assert.throws(()=>host.querySelectorAll('p, :unknown'),/Unsupported native query selector/);
  assert.throws(()=>host.querySelectorAll(''),/Unsupported native query selector/);
  assert.equal(saved.item(0),a);
  assert.equal(saved.item(1),b);
  assert.equal(saved.item(2),null);
  assert.equal(a.offsetHeight,43);
  assert.equal(a.offsetWidth,283);
  // Change only the native layout, independently of CSS or Angular.
  first.bounds={...first.bounds,width:391,height:52};
  assert.equal(first.props.height,43);
  await measure(2,52,391);
  await emit(button('Grow'),'activate');
  await until(()=>row('Row A tall'));
  assert.equal(row('Row A tall'),first);
  assert.equal(first.props.height,61);
  first.bounds={...first.bounds,height:first.props.height};
  await measure(2,61,391);
  await emit(button('Remove first'),'activate');
  await until(()=>!row('Row A tall'));
  assert.equal(row('Row B'),second);
  assert.equal(a.isConnected,false);
  assert.equal(a.offsetHeight,0);
  assert.equal(a.offsetWidth,0);
  await measure(1,43,319);
  await emit(button('Remove first'),'activate');
  await until(()=>row('Empty list'));
  await measure(0,43,0);
  assert.equal(page.saved,saved);
  assert.equal(saved.length,2);
  assert.equal(host.querySelectorAll('.virtual-scroll-item').length,0);
  assert.equal(saved[0],a);
  assert.equal(saved.item(1),b);
  assert.equal(b.isConnected,false);
  assert.equal(b.offsetHeight,0);
  assert.equal(b.offsetWidth,0);
  assert.equal('document' in ctx,false);
  if(process.argv.includes('--destroy')) app.app.destroy();
  app.close();
  console.log('PASS original item sizing, static query results and detached bounds');
} else if(process.argv[2]==='target'){
  const page=app.instance;
  assert.equal(page.show,true);
  assert.equal(page.device,8);
  assert.equal(page.linux,8);
  assert.equal(page.macStore,false);
  assert.equal(page.portable,false);
  const labels=['Device 8 / Linux 8','Mac App Store false / Windows portable false'];
  const initial=packaged ? 'true/true/true' : 'false/false/false';
  assert.deepEqual(captions(),[...labels,'Pending','Release Unknown','Package '+initial]);
  // Preload fields are initial values. Later environment changes cannot
  // change the value observed by another change detection pass.
  ctx.process.env=new Proxy({}, {get(){throw Error('late read')},has(){throw Error('late lookup')}});
  assert.equal(page.packaging(),initial);
  const check=button('Check description');
  await emit(check,'activate');
  await until(()=>captions().includes('runInBackgroundDesc'));
  assert.deepEqual(captions(),[...labels,'runInBackgroundDesc','Release 2026.12.0','Package '+initial]);
  assert.equal(button('Check description'),check);
  assert.equal('ipc' in ctx,false);
  console.log('PASS Linux device, startup visibility, packaging',initial,'description and release',page.version());
  if(process.argv.includes('--destroy')) app.app.destroy();
  app.close();
  assert.equal(check.events.size,0);
} else if(process.argv[2]==='media'){
  assert.equal('matchMedia' in ctx,false);
  assert.equal('getComputedStyle' in ctx,false);
  const page=app.instance;
  assert.equal(page.initialSize,14);
  const query=page.query;
  const first=button('Retained');
  const marker=all('text').find(n=>n.props.text==='Marker');
  assert.ok(first && marker);
  const doc=app.renderer.document;
  const view=doc.defaultView;
  assert.equal(view.eventListeners.get('resize')?.size,1);
  assert.equal(doc.eventListeners.get('keyup')?.size,1);
  assert.equal(captions().includes('Key none'),true);
  for(let i=0;i<100;i++){
    const transient=page.keys.subscribe(()=>assert.fail('unsubscribed RxJS listener ran'));
    assert.equal(doc.eventListeners.get('keyup')?.size,2);
    transient.unsubscribe();
    assert.equal(doc.eventListeners.get('keyup')?.size,1);
  }
  const activate=active=>win.opts.onEvent({type:'activation',active});
  for(const active of [true,false,true]){
    activate(active);
    await until(()=>captions().includes(active?'Active':'Inactive'));
  }
  await emit(first,'keyup',{keyval:0xff1b});
  await until(()=>captions().includes('Key Escape'));
  const events=[];
  const removed=()=>assert.fail('removed listener');
  const abort=new AbortController();
  let once=0,legacy=0;
  const count=()=>legacy++;
  for(let i=0;i<100;i++){
    query.addEventListener('change',removed);
    query.removeEventListener('change',removed);
  }
  query.addEventListener('change',removed,{signal:abort.signal});
  abort.abort();
  query.addEventListener('change',()=>++once,{once:true});
  query.addListener(count);
  function observe(e){
    assert.equal(e.target,query);
    assert.equal(e.currentTarget,this);
    assert.equal(this,query);
    assert.equal(e.matches,page.read());
    assert.equal(e.media,'(min-width: 768px)');
    query.removeEventListener('change',removed);
    events.push(e);
  }
  query.addEventListener('change',observe);
  query.addEventListener('change',observe);
  query.addEventListener('change',removed);
  let propertyChanges=0;
  query.onchange=()=>propertyChanges++;
  const resize=(width,height)=>win.opts.onEvent({type:'resize',width,height});
  for (const [w,h,color,n] of [[640,640,'#123456',0],[700,640,'#2468ab',0],[700,550,'#abcdef',0],
      [680,550,'#123456',0],[768,550,'#abcdef',1],[768,550,'#abcdef',1],[880,600,'#2468ab',1],
      [767,600,'#2468ab',2],[500,640,'#123456',2],[820,660,'#2468ab',3]]){
    resize(w,h);
    const wide=w>=768;
    const measure=wide?27:21;
    await until(()=>captions().includes((wide?'Wide ':'Compact ')+n) && marker.props.color===color &&
      captions().includes('Size 14 / '+measure) && captions().includes(w<681?'Small':'Large'));
    assert.equal(page.measure(),measure);
    assert.equal(win.root.props.background,wide?'#fbf7ee':'#f4f7fa');
    assert.equal(marker.props.fontSize,measure);
    assert.equal(all('text').find(el=>el.props.text==='Size 14 / '+measure).props.fontSize,13);
    assert.equal(page.wide(),wide);
    assert.equal(page.read(),wide);
    assert.equal(query.matches,wide);
    assert.equal(events.length,n);
    assert.equal(propertyChanges,n);
    assert.equal(first,button('Retained'));
    assert.equal(captions().includes('Wide rules'),wide);
    assert.equal(captions().includes('Narrow rules'),!wide);
    if(n===1)query.removeListener(count);
  }
  assert.equal(once,1);
  assert.equal(legacy,1);
  assert.ok(events.every(e=>e.currentTarget===null));
  assert.deepEqual(diagnostics,[]);
  if(process.argv.includes('--destroy')){
    app.app.destroy();
    await Promise.resolve();
  }
  app.close();
  resize(640,640);
  assert.ok(page.subscription.closed);
  assert.ok(page.focused.closed && page.blurred.closed);
  assert.equal(doc.eventListeners.size,0);
  assert.equal(view.eventListeners.size,0);
  assert.equal(page.small(),false);
  console.log('PASS RxJS resize, activation, document keys and 100 unsubscribe cycles');
  assert.equal(query.onchange,null);
  assert.equal(events.length,3);
  assert.throws(()=>query.addListener(count),/closed/);
  assert.throws(()=>page.measure(),/closed/);
  console.log('PASS original signals, media change events, CSS-only frames and teardown');
} else if(process.argv[2]==='styles'){
  const heading=all('text').find(n=>n.props.text==='Пример');
  assert.ok(heading);
  assert.equal(heading.props.color,'#2468ab');
  assert.equal(heading.props.fontSize,27);
  const section=all('row').find(n=>n.children.includes(heading));
  assert.equal(section?.props.padding,16);
  app.close();
  console.log('PASS global CSS, Sass and Tailwind layout on the same native tree');
} else if(process.argv[2]==='zone'){
  assert.ok(captions().includes('In zone true'));
  let idle=false;
  app.app.whenStable().then(()=>{idle=true;});
  const first=button('Count 0');
  assert.ok(captions().includes('Size 640x640 / 0 / 0 / 0'));
  for(const [width,height,events] of [[800,500,1],[800,500,1],[720,560,2]]){
    win.opts.onEvent({type:'resize',width,height});
    await until(()=>captions().includes('Size '+width+'x'+height+' / '+events+' / '+events+' / 1'));
    assert.equal(button('Count 0'),first);
  }
  assert.deepEqual([...app.instance.mediaZones],[true,false,true,false]);
  assert.deepEqual([...app.instance.resizeZones],[true,false,true,false]);
  first.bounds={x:15,y:30,width:120,height:30};
  for(let i=1;i<=2;i++){
    const pt={button:1,x:8,y:9,modifiers:5};
    await emit(first,'pointerdown',pt);
    await emit(first,'pointerup',pt);
    await emit(first,'keyup',{keyval:0xff1b});
    await until(()=>captions().includes('Events '+[i,i,i,i,i].join(' / ')));
    assert.equal(app.instance.point,'0,1,23,39,true,true');
    assert.equal(button('Count '+(i-1)),first,'Pointer must not duplicate activation');
    await emit(first,'activate');
    await until(()=>button('Count '+i));
    assert.equal(button('Count '+i),first);
    assert.equal(idle,false,'The interval must still be active while painting');
  }
  const text=all('text').find(n=>n.props.text==='In zone true');
  text.bounds={x:44,y:60,width:150,height:40};
  await emit(text,'pointerdown',{button:3,x:53,y:74});
  assert.equal(app.instance.scene,'2,2,53,74,1,true');
  assert.equal(app.instance.global,2,'The text press must stop at its containing element');
  const stale = first.events.get('pointerdown');
  app.close();
  stale({button:1,x:8,y:9});
  assert.equal(app.instance.presses,2);
  assert.equal(ctx.finished,true);
  assert.equal(ctx.destroyed,1);
  win.opts.onEvent({type:'resize',width:400,height:400});
  console.log('PASS native event mapping, coordinates, controls, keyboard and late event suppression');
  assert.equal(app.instance.direct,2);
  assert.equal(app.instance.angular,2);
  assert.equal(ctx.sizes,1);
  assert.deepEqual([...app.instance.resizeZones],[true,false,true,false]);
  console.log('PASS independent RxJS registration zones and teardown');
  console.log('PASS changed native bounds, resize listeners, Angular HostListener and release');
  console.log('PASS Angular Zone, native listeners, Promise and timer updates without ticks');
} else if(process.argv[2]==='zone-major'){
  const control=button('Count 0');
  assert.ok(control);
  for(let n=0;n<=2;n++){
    if(n)await emit(control,'activate');
    const label='Promise '+n+' / Timer '+n;
    await until(()=>button('Count '+n) && captions().includes(label));
    assert.equal(button('Count '+n),control);
    const {count,promises,timers}=app.instance;
    assert.deepEqual([count,promises,timers],[n,n,n]);
    console.log('PASS Count',n,label);
  }
  const stale=control.events.get('activate');
  app.close();
  stale({});
  assert.equal(app.instance.count,2);
  assert.equal(control.events.size,0);
  assert.deepEqual(diagnostics,[]);
} else if(process.argv[2]==='major'){
  const control=button('Count 0');
  assert.ok(control);
  for(let n=0;n<=2;n++){
    if(n)await emit(control,'activate');
    await until(()=>button('Count '+n) && captions().includes('Double '+2*n));
    assert.equal(app.instance.count(),n);
    assert.equal(app.instance.doubled(),2*n);
    assert.equal(control,button('Count '+n));
    assert.equal(all('text').find(item=>item.props.text==='Double '+2*n).props.color,'#2468ab');
  }
  assert.deepEqual(diagnostics,[]);
  app.close();
  console.log('PASS standalone count and computed, retained button, external CSS');
} else if(process.argv[2]==='module'){
  const first=button('Count 0');
  assert.ok(first);
  await emit(first,'activate');
  await until(()=>button('Count 1') && captions().includes('Готово'));
  assert.equal(first,button('Count 1'));
  const paragraph=all('text').find(n=>n.props.text==='Готово');
  assert.equal(paragraph.props.color,'#2468ab');
  assert.equal(paragraph.props.background,'#fffabc');
  const label=all('text').find(n=>n.props.text==='Accessible name');
  assert.ok(label.props.fontSize>0 && label.props.lineHeight>0);
  assert.equal(label.props.color,'#00000000');
  assert.equal(label.props.height,65);
  const small=all('text').find(n=>n.props.text==='Small');
  assert.equal(small.props.fontSize,1);
  assert.equal(small.props.color,'#000000');
  await emit(first,'activate');
  await until(()=>button('Count 2'));
  assert.equal(paragraph,all('text').find(n=>n.props.text==='Готово'));
  assert.equal(paragraph.props.color,'#000000');
  assert.equal(paragraph.props.background,'#00000000');
  assert.equal(label,all('text').find(n=>n.props.text==='Accessible name'));
  assert.equal(label.props.color,'#000000');
  assert.equal(label.props.fontSize,18);
  assert.equal(label.props.lineHeight,22);
  assert.equal(label.props.height,32);
  app.close();
  assert.equal(ctx.destroyed,1);
  console.log('PASS Angular module, click, view update, component CSS and teardown');
} else {
  await until(()=>app && all('entry').length===1);
  assert.ok(!ctx.document && !ctx.window);
  assert.ok(captions().includes('Todos'));
  const header=all('entry')[0];
  const title=all('text').find(x=>x.props.text==='Todos');
  assert.equal(title.props.color,'#b83f45');
  assert.equal(title.props.fontSize,80);
  console.log('PASS real Angular bootstrap, original CSS and initial native field');
  for (const text of ['Первая','Вторая']){
    await emit(header,'input',{text});
    await emit(header,'keyup',{keyval:0xff0d});
    await until(()=>captions().includes(text));
  }
  const master=all('text').find(n=>n.props.text==='Toggle All Input');
  assert.ok(master.props.fontSize>0 && master.props.lineHeight>0);
  assert.equal(master.props.color,'#00000000');
  assert.equal(header,all('entry')[0]);
  await emit(all('toggle')[1],'change',{checked:true});
  await until(()=>captions().some(s=>s.includes('1 item left')));
  await emit(button('Active'),'activate');
  await until(()=>!captions().includes('Первая') && captions().includes('Вторая'));
  await emit(button('Completed'),'activate');
  await until(()=>captions().includes('Первая') && !captions().includes('Вторая'));
  await emit(button('All'),'activate');
  await until(()=>captions().includes('Первая') && captions().includes('Вторая'));
  console.log('PASS native inputs, FormsModule, events, service, @for, checkboxes and Angular Router filters');
  await emit(all('text').find(x=>x.props.text==='Вторая'),'over');
  await until(()=>button('Delete todo'));
  await emit(all('text').find(x=>x.props.text==='Вторая'),'out');
  await until(()=>!button('Delete todo'));
  console.log('PASS CSS hover shows and hides the accessible delete button');
  await emit(all('text').find(x=>x.props.text==='Вторая'),'dblclick');
  await until(()=>all('entry').length===2 && all('entry')[1].props.text==='Вторая');
  await emit(all('entry')[1],'input',{text:'Новое имя'});
  await emit(all('entry')[1],'keyup',{keyval:0xff0d});
  await until(()=>captions().includes('Новое имя'));
  await emit(button('Clear completed'),'activate');
  await until(()=>!captions().includes('Первая'));
  await emit(all('toggle')[0],'change',{checked:true});
  await until(()=>button('Clear completed'));
  await emit(button('Clear completed'),'activate');
  await until(()=>!captions().includes('Новое имя') && !button('All'));
  assert.equal(header,all('entry')[0]);
  app.close();
}
if(!ctx.rejectBootstrap && !ctx.failClose) assert.ok(win.closed && app.app.destroyed);
assert.equal([...nodes].reduce((n,x)=>n+x.events.size,0),0);
assert.deepEqual(errors,[]);
console.log('CSS diagnostics',diagnostics);
if(!ctx.rejectBootstrap && !ctx.failClose) console.log('PASS window close and listener cleanup');
