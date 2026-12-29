// AOT bundle and Angular DI are real. Only the native I/O endpoint is instrumented.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {runInNewContext} from 'node:vm'

const entry = readFileSync(resolve(process.argv[2],'host-values-native/application.js'),'utf8')

async function exercise(env,expected,fail) {
  let opened, win
  const errors=[], lines=[]
  class Element {
    constructor(kind,props,children) {
      Object.assign(this,{kind,props:{...props},children,events:new Map()})
    }
    on(name,cb){this.events.set(name,cb);return ()=>this.events.delete(name)}
    update(delta){Object.assign(this.props,delta)}
    setChildren(children){this.children=children}
    dispose(){this.events.clear()}
  }
  class Window {
    constructor(opts){
      if (fail==='window') throw Error('Window unavailable')
      this.opts=opts;win=this
    }
    setRoot(root){this.root=root}
    open(){this.opened=true}
    dispose(){this.closed=true}
  }
  let failure
  const ctx = {console:{log:s=>lines.push(s),warn:s=>errors.push(s),error:(s,error,doc)=>{
    if (s==='Startup failed') failure={error,doc}
    else errors.push(s)
  }},
    setTimeout,clearTimeout,setInterval,clearInterval,queueMicrotask,AbortController,AbortSignal,
    performance:{now:()=>performance.now(),mark(){},measure(){}},
    process:{env,getBuiltinModule(name) {
      assert.equal(name,'nona:gui')
      return {Window,Element,ready:value=>{opened=value}}
    }}}
  runInNewContext(entry,ctx,{filename:'application.js'})
  const end=performance.now()+4000
  while(!opened && !failure && performance.now()<end) await new Promise(done=>setImmediate(done))
  if (fail) {
    assert.ok(!win && !opened && failure)
    const {doc,error}=failure
    assert.match(error.message,fail==='window'?/Window unavailable/:/Unsupported native message locale/)
    assert.equal(doc.body.ownerDocument,null)
    assert.equal(doc.documentElement.ownerDocument,null)
    assert.equal(doc.host.ownerDocument,null)
    assert.equal(doc.body.children.length,0)
    assert.equal(doc.invalidate,undefined)
    assert.equal(doc.bounds,undefined)
    assert.equal(doc.query,undefined)
    assert.equal(doc.defaultView.eventListeners.size,0)
    assert.throws(()=>doc.addEventListener('keyup',()=>{}),/closed/)
    return
  }
  assert.equal(failure,undefined)
  assert.deepEqual(errors,[])
  assert.ok(opened && win.opened)
  for (const name of ['window','document','navigator','HTMLElement']) assert.equal(name in ctx,false)
  const {renderer,instance}=opened
  const doc=renderer.document
  const view=doc.defaultView
  assert.equal(doc.host,renderer.host)
  assert.notEqual(doc.body,renderer.host)
  assert.equal(doc.body.ownerDocument,doc)
  assert.ok(doc.body.contains(renderer.host))
  assert.ok(doc.documentElement.isConnected && doc.body.isConnected && renderer.host.isConnected)
  assert.equal(renderer.host.parent,null)
  assert.ok(doc.body.classList.contains('ready'))
  assert.ok(!renderer.host.classList.contains('ready'))
  assert.throws(()=>{doc.body.innerHTML=''},/does not support innerHTML/)
  assert.throws(()=>doc.body.outerHTML,/does not support outerHTML/)
  assert.equal(view.document,doc)
  assert.equal(instance.doc,doc)
  assert.equal(instance.view,view)
  assert.equal(instance.language,expected)
  assert.equal(view.navigator.language,expected)
  assert.equal(view.navigator.userAgent,'Nona GTK Desktop')
  assert.equal(Reflect.set(view.navigator,'userAgent',' Safari/'),false)
  assert.equal(Reflect.set(view.navigator,'language','xx'),false)
  assert.equal(Reflect.set(view,'navigator',{}),false)
  assert.ok(!('env' in view.navigator))
  for (const [source,name] of [[view,'resize'],[doc,'keyup']]) {
    const stopped=new AbortController()
    stopped.abort()
    const before=source.eventListeners.get(name)?.size ?? 0
    source.addEventListener(name,()=>assert.fail('aborted listener called'),{signal:stopped.signal})
    assert.equal(source.eventListeners.get(name)?.size ?? 0,before)
    assert.throws(()=>source.addEventListener(name,()=>{},true),/capture/)
    assert.throws(()=>source.addEventListener('drop',()=>{}),/Unsupported native/)
    assert.throws(()=>source.addEventListener('unhandled',()=>{}),/Unsupported native/)
  }
  for (const source of [view,doc,doc.body,doc.documentElement]) {
    assert.throws(()=>{source.ondrop=()=>{}},/Unsupported native/)
    assert.throws(()=>{source.ondragover=()=>{}},/Unsupported native/)
    assert.throws(()=>source.addEventListener('dragenter',()=>{}),/Unsupported native/)
  }
  assert.throws(()=>doc.attachHost(renderer.host),/already attached/)
  const tree=node=>[node,...node.children.flatMap(tree)]
  const caption=()=>tree(win.root).find(n=>n.kind==='text')?.props.text
  assert.equal(caption(),'Ready '+expected+' desktop')
  const button=tree(win.root).find(n=>n.kind==='button')
  const steps=[]
  function log(event) {
    assert.equal(event.currentTarget,this)
    const path=event.composedPath()
    assert.equal(path.at(-5),renderer.host)
    assert.equal(path.at(-4),doc.body)
    assert.equal(path.at(-3),doc.documentElement)
    steps.push(this.name)
  }
  doc.body.addEventListener('click',log,{once:true})
  const off=renderer.listen('body','click',event=>{
    assert.equal(event.currentTarget,doc.body)
    steps.push('renderer')
  })
  doc.documentElement.addEventListener('click',log)
  assert.equal(renderer.observes(renderer.host,'click'),true)
  button.events.get('activate')({})
  await opened.applied()
  assert.deepEqual(steps,['body','renderer','html'])
  off()
  doc.documentElement.removeEventListener('click',log)
  assert.equal(renderer.observes(renderer.host,'click'),false)
  assert.equal(caption(),'Clicked '+expected+' desktop')
  assert.ok(!doc.body.classList.contains('ready'))
  doc.body.setAttribute('class','fresh')
  doc.body.classList.add('second')
  assert.equal(doc.body.getAttribute('class'),'fresh second')
  assert.equal(tree(win.root).find(n=>n.kind==='button'),button)
  let calls=0
  const listener=()=>{calls++}
  view.addEventListener('resize',listener)
  win.opts.onEvent({type:'resize',width:810,height:630})
  await opened.applied()
  assert.equal(calls,1)
  assert.equal(instance.resizeCalls(),1,'a shared listener must run once')
  win.opts.onEvent({type:'resize',width:790,height:600})
  await opened.applied()
  assert.equal(instance.resizeCalls(),1,'removal by the injected view applies to both routes')
  assert.equal(view.innerWidth,790)
  win.opts.onEvent({type:'close'})
  assert.ok(opened.app.destroyed && win.closed)
  assert.equal(view.eventListeners.size,0)
  assert.equal(doc.eventListeners.size,0)
  assert.throws(()=>view.addEventListener('resize',listener),/closed/)
  assert.ok(!button.events.size)
  assert.deepEqual(lines.filter(s=>s.startsWith('PASS host values destroy')),['PASS host values destroy 1'])
  assert.deepEqual(errors,[])
}

for (const [env,expected] of [
  [{LC_ALL:'ru_RU.UTF-8',LC_MESSAGES:'es_ES',LANG:'en_US'},'ru-RU'],
  [{LC_ALL:'',LC_MESSAGES:'pt_BR.UTF-8',LANG:'en_US'},'pt-BR'],
  [{LANG:'de_DE.UTF-8'},'de-DE'],[{LANG:'C.UTF-8'},'en-US'],[{},'en-US'],
]) test('one injector and renderer identity under '+JSON.stringify(env),()=>exercise(env,expected))

test('dispose the retained tree on initializer failure',()=>exercise({LANG:'sr_RS@latin'},null,'initializer'))
test('dispose the retained tree on window failure',()=>exercise({},null,'window'))
