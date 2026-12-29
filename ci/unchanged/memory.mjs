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
  setChildren(c){this.children=c;}
  on(name,fn){this.events.set(name,fn);return ()=>this.events.delete(name);}
  focus(){this.events.get('focus')?.({});}
  dispose(){nodes.delete(this);this.events.clear();}
}
class Window {
  constructor(o){
    if(ctx.failWindow)throw Error('Test window unavailable');
    this.opts=o;win=this;
  }
  setRoot(root){this.root=root;return this;}
  open(){}
  dispose(){assert.ok(!this.closed,'Window already disposed');this.closed=true;}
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
const flush=()=>['zone','close-error'].includes(process.argv[2]) ? app.frameApplied() : app.applied();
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
ctx.rejectBootstrap=process.argv[2]==='reject';
ctx.failClose=process.argv[2]==='close-error';
ctx.failFactory=process.argv.includes('--early-listener');
ctx.failWindow=process.argv.includes('--fail-window');
runInNewContext(readFileSync('application.js','utf8'),ctx,{filename:'application.js'});
await until(()=>ctx.rejectBootstrap ? ctx.rejected : ctx.failWindow ? ctx.startupError : !!app);
assert.equal('window' in ctx,false);
assert.equal('document' in ctx,false);
if(['module','styles'].includes(process.argv[2])){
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
if(ctx.rejectBootstrap){
  assert.match(ctx.rejected,/requires one declared AOT bootstrap component/);
  assert.ok(!win && !app);
  console.log('PASS interval cleanup after early module rejection');
} else if(ctx.failClose){
  const destroy = process.argv.includes('--destroy-module') ? () => ctx.testModule.destroy() :
    process.argv.includes('--destroy-app') ? () => app.app.destroy() : () => app.close();
  assert.throws(destroy,/Close failure/);
  await new Promise(done=>setImmediate(done));
  assert.ok(win.closed);
  console.log('PASS interval cleanup despite failing application destroy hook');
} else if(ctx.failWindow){
  assert.equal(ctx.startupError,'Test window unavailable');
  assert.ok(!app && !win && !ctx.testModule);
  assert.equal(ctx.destroyed,1);
  assert.equal(nodes.size,0);
  console.log('PASS NgModule teardown after window construction failure');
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
  assert.ok(captions().includes('Guarded 1'));
  for(const [width,height,events] of [[800,500,1],[800,500,1],[720,560,2]]){
    win.opts.onEvent({type:'resize',width,height});
    await until(()=>captions().includes('Size '+width+'x'+height+' / '+events+' / '+events+' / 1'));
    assert.equal(button('Count 0'),first);
    assert.ok(captions().includes('Guarded '+(events+1)));
  }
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
  win.opts.onEvent({type:'resize',width:400,height:400});
  assert.equal(app.instance.direct,2);
  assert.equal(app.instance.guarded,3);
  assert.equal(app.instance.angular,2);
  assert.equal(ctx.sizes,1);
  console.log('PASS changed native bounds, resize listeners, Angular HostListener and release');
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
if(!ctx.rejectBootstrap && !ctx.failClose && !ctx.failWindow) assert.ok(win.closed && app.app.destroyed);
assert.equal([...nodes].reduce((n,x)=>n+x.events.size,0),0);
assert.deepEqual(errors,[]);
console.log('CSS diagnostics',diagnostics);
if(!ctx.rejectBootstrap && !ctx.failClose && !ctx.failWindow) console.log('PASS window close and listener cleanup');
