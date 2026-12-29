// Run the emitted bundle in a fresh process without any browser globals.
// Only the output device is a test double. Native input is exercised separately.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

let win, app;
const nodes=new Set();
class Element {
  constructor(kind,props,children){ this.kind=kind;this.props={...props};this.children=children;this.events=new Map();nodes.add(this); }
  update(p){Object.assign(this.props,p);}
  attach(window){
    this.owner=window;
    for(const child of this.children)child.attach(window);
  }
  setChildren(c){
    this.children=c;
    if(this.owner)for(const child of c)child.attach(this.owner);
  }
  on(name,fn){this.events.set(name,fn);return ()=>this.events.delete(name);}
  focus(){this.events.get('focus')?.({});}
  dispose(){
    if(!nodes.delete(this))return;
    for(const child of this.children)child.dispose();
    this.children=[];
    this.events.clear();
    this.owner=null;
  }
}
class Window {
  constructor(o){
    if(ctx.failWindow)throw Error('Test window unavailable');
    this.opts=o;win=this;
  }
  setRoot(root){this.root=root;root?.attach(this);return this;}
  open(){}
  dispose(){
    assert.ok(!this.closed,'Window already disposed');
    this.closed=true;
    // Nona releases even detached elements owned by this window. Check
    // subscriptions before the device clears them, including failed teardown.
    for(const node of nodes)assert.equal(node.events.size,0,'Native listener still active');
    for(const node of nodes)if(node.owner===this)node.dispose();
    this.root=null;
  }
}
const errors=[];
const diagnostics=[];
const marks=new Set();
const ctx={AbortController,AbortSignal,process:{getBuiltinModule(name){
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
const flush=()=>process.argv[2]==='zone' ? app.frameApplied() : app.applied();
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
ctx.failWindow=process.argv.includes('--fail-window');
ctx.failClose=process.argv.includes('--fail-module') || process.argv.includes('--fail-app');
runInNewContext(readFileSync('application.js','utf8'),ctx,{filename:'application.js'});
await until(()=>ctx.failWindow ? ctx.startupError : !!app);
assert.equal('window' in ctx,false);
assert.equal('document' in ctx,false);
if(process.argv[2]==='module'){
  assert.equal(typeof ctx.Zone,'undefined');
  assert.equal(marks.has('Zone'),false);
} else {
  assert.equal(typeof ctx.Zone,'function');
  // The two locked ESM versions mark each patch only when it is installed.
  const active=[...marks].filter(name=>name.startsWith('Zone:')).sort();
  assert.deepEqual(active,['Zone:ZoneAwarePromise','Zone:queueMicrotask','Zone:timers','Zone:toString','Zone:util']);
  assert.equal('EventTarget' in ctx,false);
  assert.equal('XMLHttpRequest' in ctx,false);
}
if(ctx.failWindow){
  assert.equal(ctx.startupError,'Test window unavailable');
  assert.ok(!app && !win && !ctx.testModule);
  assert.equal(ctx.destroyed,1);
  assert.equal(nodes.size,0);
  console.log('PASS NgModule teardown after window construction failure');
} else if(ctx.failClose){
  const destroy=process.argv.includes('--fail-module') ? ()=>ctx.testModule.destroy() : ()=>app.app.destroy();
  assert.throws(destroy,/Close failure/);
  await new Promise(done=>setImmediate(done));
  assert.ok(win.closed && app.app.destroyed);
  assert.equal(nodes.size,0);
  console.log('PASS window release despite failing application destroy listener');
} else if(process.argv[2]==='zone'){
  assert.ok(captions().includes('In zone true'));
  let idle=false;
  app.app.whenStable().then(()=>{idle=true;});
  const first=button('Count 0');
  for(let i=1;i<=2;i++){
    await emit(first,'activate');
    await until(()=>button('Count '+i));
    assert.equal(button('Count '+i),first);
    assert.equal(idle,false,'The interval must still be active while painting');
  }
  if(process.argv.includes('--destroy-module')){
    ctx.testModule.destroy();
    await new Promise(done=>setImmediate(done));
    assert.ok(win.closed && app.app.destroyed);
    assert.equal(first.events.size,0);
    console.log('PASS public NgModuleRef.destroy released the native window');
  }
  app.close();
  assert.equal(ctx.destroyed,1);
  console.log('PASS Angular Zone, native listeners, Promise and timer updates without ticks');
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
  app.app.destroy();
  await new Promise(done=>setImmediate(done));
  assert.ok(win.closed && app.app.destroyed);
  assert.equal(header.events.size,0);
  console.log('PASS public ApplicationRef.destroy released the native window');
  app.close();
}
if(!ctx.failWindow)assert.ok(win.closed && app.app.destroyed);
assert.equal(nodes.size,0,'Unreleased native elements');
assert.deepEqual(errors,[]);
console.log('CSS diagnostics',diagnostics);
console.log('PASS window close and listener cleanup');
