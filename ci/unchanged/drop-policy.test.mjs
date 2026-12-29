// Exercise the installed module with instrumented GTK references. The
// separate X11 test is the only check of real drag and drop behavior.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {runInNewContext} from 'node:vm'

const tools = resolve(process.argv[2] ?? 'out/desktop-tools')
const policy = readFileSync(join(tools,'node_modules/angular-nona-compat/workspace/gtk-drop-policy.mjs'),'utf8')
const entry = readFileSync(join(tools,'drops-native/application.js'),'utf8')
const ffi = "import {define} from 'nona:ffi'"
assert.ok(entry.startsWith(policy) && policy.includes(ffi))

function host() {
  const refs = new Map()
  const own = value => {
    if (value) refs.set(value,(refs.get(value) ?? 0) + 1)
    return value
  }
  const target = (type,phase=2) => ({type,phase,actions:3})
  const widget = (...items) => ({items,children:[]})
  const click = target('click')
  const main = widget(click)
  const windows = [main]
  const api = {
    gtk_window_get_toplevels:()=>windows,
    gtk_widget_get_first_child:node=>node.children[0] ?? null,
    gtk_widget_get_next_sibling:node=>node.next ?? null,
    gtk_widget_observe_controllers:node=>own(node.items),
    gtk_drop_target_get_type:()=>'sync',
    gtk_drop_target_async_get_type:()=>'async',
    gtk_drop_target_get_actions:item=>item.actions,
    gtk_drop_target_set_actions(item,value) {
      assert.equal(item.type,'sync')
      if (!item.fixed) item.actions=value
    },
    gtk_drop_target_async_get_actions:item=>item.actions,
    gtk_drop_target_async_set_actions(item,value) {
      assert.equal(item.type,'async')
      if (!item.fixed) item.actions=value
    },
    gtk_event_controller_get_propagation_phase:item=>item.phase,
    gtk_event_controller_set_propagation_phase(item,value) {
      if (!item.refuses) item.phase=value
    },
    g_type_check_instance_is_a:(item,type)=>item.type===type,
    g_list_model_get_n_items:list=>list.length,
    g_list_model_get_item:(list,i)=>own(list[i]),
    g_object_unref(item) {
      assert.ok(refs.has(item),'Unexpected unref')
      if (refs.get(item)===1) refs.delete(item)
      else refs.set(item,refs.get(item)-1)
    },
  }
  function define(lib,name) {
    assert.ok(Object.hasOwn(api,name),name)
    return api[name]
  }
  return {define,main,click,windows,refs,target,widget}
}
const binding = context => runInNewContext(policy.replace(ffi,'')+'\nnativeDropPolicy',context)

test('reject a missing registration and ambiguous GTK window ownership', () => {
  for (const count of [0,2]) {
    const h=host()
    const obj=binding(h)
    assert.throws(()=>obj.attach(),/Missing or repeated/)
    h.windows.length=count
    obj.enable()
    assert.throws(()=>obj.enable(),/single GTK/)
    assert.throws(()=>obj.attach(),/exactly one GTK/)
    obj.dispose()
    assert.equal(h.refs.size,0)
  }
})

test('handle sync and async controllers, leave gestures alone and balance every reference', () => {
  const h=host()
  const obj=binding(h)
  const a=h.target('sync'), b=h.target('async'), control=h.target('key')
  const child=h.widget(control)
  h.main.children.push(child)
  child.next=h.widget(a)
  child.next.children.push(h.widget(b))
  obj.enable()
  obj.attach()
  obj.refresh()
  assert.deepEqual([a.phase,b.phase,h.click.phase,control.phase],[0,0,2,2])
  assert.deepEqual([a.actions,b.actions,h.click.actions,control.actions],[0,0,3,3])
  for (const type of ['sync','async']) {
    child.items.push({...h.target(type),fixed:true})
    assert.throws(()=>obj.refresh(),/Failed to disable GTK .*actions/)
    child.items.pop()
    assert.deepEqual([...h.refs.keys()],[h.main])
  }
  assert.deepEqual([...h.refs.keys()],[h.main])
  child.items.push({type:'async',phase:3,refuses:true})
  assert.throws(()=>obj.refresh(),/Failed to disable/)
  assert.deepEqual([...h.refs.keys()],[h.main])
  obj.dispose()
  obj.dispose()
  obj.refresh()
  assert.equal(h.refs.size,0)
})

async function exercise(failure) {
  const h=host()
  let opened,win
  const errors=[],lines=[]
  const fields=[]
  class Element {
    constructor(kind,props,children) {
      Object.assign(this,{kind,props:{...props},children,events:new Map()})
      if (kind==='entry') {
        this.controller=h.target('sync')
        this.node=h.widget(this.controller)
        h.main.children.push(this.node)
        fields.push(this)
      }
    }
    on(name,cb){this.events.set(name,cb);return ()=>this.events.delete(name)}
    update(delta){Object.assign(this.props,delta)}
    setChildren(children){
      // A retained Element can receive a new native control when its parent changes.
      for (const child of children) {
        if (child.kind==='entry' && !this.children.includes(child)) {
          child.controller=h.target('sync')
          child.node.items=[child.controller]
        }
      }
      this.children=children
    }
    dispose(){if(this.node) h.main.children=h.main.children.filter(c=>c!==this.node)}
  }
  class Window {
    constructor(opts){this.opts=opts;win=this}
    setRoot(root){this.root=root}
    open(){}
    dispose(){this.closed=true}
  }
  const ctx = {define:h.define,console:{log:s=>lines.push(s),warn:s=>errors.push(s),error:s=>errors.push(s)},
    setTimeout,clearTimeout,setInterval,clearInterval,queueMicrotask,AbortController,AbortSignal,
    performance:{now:()=>performance.now(),mark(){},measure(){}},
    process:{getBuiltinModule(name){
      assert.equal(name,'nona:gui')
      return {Window,Element,ready:value=>{opened=value}}
    }}}
  runInNewContext(entry.replace(ffi,''),ctx,{filename:'application.js'})
  const end=performance.now()+4000
  while(!opened && !errors.length && performance.now()<end) await new Promise(done=>setImmediate(done))
  assert.deepEqual(errors,[])
  assert.ok(opened)
  for (const name of ['window','document','DragEvent','DataTransfer']) assert.equal(name in ctx,false)
  const tree=node=>[node,...node.children.flatMap(tree)]
  const caption=()=>tree(win.root).find(n=>n.kind==='text')?.props.text
  assert.equal(caption(),'Ready')
  assert.equal(fields.length,1)
  assert.equal(fields[0].props.text,'safe')
  assert.equal(fields[0].controller.phase,0)
  const {renderer}=opened
  const doc=renderer.document
  function guard(target) {
    for (const name of ['drag','dragstart','dragend','dragenter','dragleave','dragover','drop']) {
      assert.throws(()=>target.addEventListener(name,()=>{}),/cannot deliver/)
      assert.throws(()=>renderer.listen(target,name+'.prevent',()=>{}),/cannot deliver/)
      assert.ok(!target.eventListeners.has(name))
    }
    for (const name of ['draggableChange','dragon','dragCountChanged']) {
      const off=renderer.listen(target,name,()=>{})
      off()
    }
  }
  for (const target of [doc,doc.defaultView,renderer.host,renderer.host.children.find(c=>c.name==='input')]) guard(target)
  tree(win.root).find(n=>n.kind==='button').events.get('activate')({})
  await opened.applied()
  assert.equal(caption(),'Replaced')
  assert.equal(fields.length,2)
  assert.equal(fields[1].controller.phase,0)
  assert.equal(fields[1].props.text,'safe')
  assert.deepEqual(h.main.children,[fields[1].node])
  const field=renderer.host.children.find(c=>c.name==='input')
  guard(field)
  const parents=[renderer.createElement('div'),renderer.createElement('div')]
  for (const parent of parents) renderer.appendChild(renderer.host,parent)
  await opened.applied()
  for (const parent of parents) {
    const old=fields[1].controller
    renderer.appendChild(parent,field)
    await opened.applied()
    assert.equal(fields.length,2)
    assert.notEqual(fields[1].controller,old)
    assert.equal(fields[1].controller.phase,0,'reparented control accepts drops')
    assert.equal(fields[1].controller.actions,0)
  }
  const extra=h.target('async')
  fields[1].node.items.push(extra)
  win.opts.onEvent({type:'resize',width:800,height:640})
  assert.equal(extra.phase,0)
  fields[1].events.get('input')({text:'typed'})
  await opened.applied()
  assert.equal(caption(),'Input typed')
  assert.equal(h.click.phase,2)
  assert.throws(()=>opened.renderer.listen('document','drop',()=>{}),/cannot deliver/)
  if (failure==='frame') {
    renderer.appendChild(parents[0],renderer.createElement('input'))
    const invalid=renderer.createElement('input')
    renderer.setAttribute(invalid,'type','date')
    renderer.appendChild(renderer.host,invalid)
    await assert.rejects(opened.frameApplied(),/Unsupported native input type/)
    assert.equal(fields.length,3)
  } else if (failure==='refresh') {
    fields[1].node.items.push({type:'async',phase:3,refuses:true})
    assert.throws(()=>win.opts.onEvent({type:'scale'}),/Failed to disable/)
  }
  if (failure) assert.ok(opened.app.destroyed && win.closed)
  win.opts.onEvent({type:'close'})
  assert.ok(opened.app.destroyed && win.closed)
  assert.equal(h.refs.size,0)
  assert.deepEqual(lines.filter(s=>s.startsWith('PASS drops destroy')),['PASS drops destroy 1'])
  assert.deepEqual(errors,[])
}

test('apply before input, guard direct listeners, remount, reparent, resize and close',()=>exercise())
test('a failed refresh closes the window and tears down Angular exactly once',()=>exercise('refresh'))
test('a partially applied frame cannot leave an unprotected field',()=>exercise('frame'))
