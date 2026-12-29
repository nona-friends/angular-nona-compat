import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import {runInNewContext} from 'node:vm'
import {hostReferences, rxjsImporters} from '../../aot-graph.mjs'
import {parseMediaQuery} from '../../workspace/media-query.mjs'

const tools = resolve(process.argv[2] ?? 'out/desktop-tools')
const babel = createRequire(join(tools,'package.json'))('@babel/core')
const link = source => hostReferences(babel, source, 'src/main.js', {timers:'./timers.js',viewport:'./viewport.js'})

test('Angular value providers retain their tokens, wrapper calls and host identity', () => {
  const source = [
    "import { WINDOW as target, DOC } from './tokens.js'",
    "import { InjectionToken as Token } from '@angular/core'",
    'const local = new Token("local")',
    'const bindings = [wrap({provide:target,useValue:window}),',
    '{useValue:document,provide:DOC},{provide:local,useValue:window}]',
  ].join('\n')
  const {globals,code}=link(source)
  assert.deepEqual(globals.map(s=>[s.key,s.adapter]),[
    ['window','hostValue'],['document','hostValue'],['window','hostValue']])
  const out=link(code)
  assert.deepEqual(out.globals,[])
  assert.match(code,/wrap\(\{provide:target,useValue:\w+\.window\}\)/)
  assert.match(code,/useValue:\w+\.document,provide:DOC/)
  for (const sample of [
    '{useValue:window}', '{provide:T,useValue:window,multi:true}',
    '{provide:T,useValue:window,...overrides}', '{provide:T,["useValue"]:window}',
    '{provide:T,useValue:window.document}', '{provide:T,useValue:document.body}',
    '{provide:T,useValue:window,useValue:document}', '{provide:T,useFactory:()=>window}',
    '{provide:getToken(),useValue:window}', '{provide:unknown,useValue:window}',
    '{provide:T,useValue:globalThis.document}', '{provide:T,useValue:navigator}',
  ]) {
    const result = link("import {T} from './tokens.js'; register("+sample+")")
    assert.ok(result.globals.length && result.globals.every(s=>!s.adapter),sample)
  }
  assert.deepEqual(link("import {T} from './tokens.js'; function p(window){return {provide:T,useValue:window}}").globals,[])
})

test('only direct native identity reads and string indexOf bind', () => {
  const source = 'const a=navigator.language, b=navigator.userAgent, c=navigator.userAgent.indexOf(navigator.language), d=window.navigator.userAgent'
  const {globals,code}=link(source)
  assert.equal(globals.length,5)
  assert.ok(globals.every(site=>site.adapter==='navigator'))
  assert.deepEqual(link(code).globals,[])
  for (const sample of [
    'navigator', 'window.navigator', 'globalThis.navigator.language', 'navigator.userAgent()',
    'navigator?.userAgent','navigator["language"]','navigator.language="a"',
    'delete navigator.userAgent','++navigator.language', 'navigator.userAgent.indexOf',
    'navigator.userAgent.indexOf?.("x")','navigator.userAgentData',
    'navigator.language.toLowerCase()', 'navigator.userAgent.indexOf.call(null,"x")',
    '({x:navigator.userAgent}=obj)', '[navigator.userAgent]=arr',
  ]) assert.ok(link(sample).globals.some(site=>!site.adapter),sample)
  assert.deepEqual(link('function f(navigator){return navigator.userAgent}').globals,[])
  for (const statement of [
    'navigator=replacement','window ||= replacement','({root:document}=refs)',
    '[navigator]=list','for (navigator of list) {}','for (window in object) {}',
  ]) {
    const out=link(statement+'; const ua=navigator.userAgent')
    assert.ok(out.globals.some(s=>!s.adapter && s.reason==='cannot assign a native host binding'),statement)
    assert.ok(out.globals.some(s=>s.adapter==='navigator'))
  }
  assert.deepEqual(link('let navigator; [navigator]=list; for (let window of list) {}').globals,[])
})

test('free constructor guards preserve evaluation order and local bindings', () => {
  const samples = [
    'return (count(), get()) instanceof (HTMLInputElement)',
    'return document.activeElement instanceof HTMLElement',
    'return get() /* instanceof */ instanceof /* instance */ Node',
    'return (get() instanceof Element) instanceof Node',
    'return get() instanceof Element instanceof HTMLButtonElement',
    'return document.querySelector("input")?.closest("form") instanceof HTMLElement',
  ]
  for (const statement of samples) {
    const code='function probe(){'+statement+'}'
    const linked = link(code)
    assert.ok(linked.globals.some(site => site.adapter === 'typeGuard'),statement)
    assert.ok(linked.globals.every(site => site.adapter),statement)
    assert.deepEqual(link(linked.code).globals,[],statement)
    assert.equal((linked.code.match(/get\(\)/g) ?? []).length,(code.match(/get\(\)/g) ?? []).length)
  }
  const shadow = 'function local(Node, Element, HTMLInputElement) { return x instanceof Node || x instanceof Element || x instanceof HTMLInputElement }'
  assert.equal(link(shadow).code,shadow)
  assert.deepEqual(link(shadow).globals,[])
  for (const code of ['new HTMLElement()', 'HTMLInputElement.prototype', 'x instanceof window.Element',
    'x instanceof globalThis.Node', 'const alias = Element', 'Node.DOCUMENT_POSITION_FOLLOWING',
    'x instanceof HTMLVideoElement', 'use(document.querySelector("input").closest)',
    'document.querySelector("input")?.closest("form")?.innerHTML',
    'document.querySelectorAll("input")[0].closest("form").innerHTML = "x"',
    'document.getElementById("x").closest("div").closest("form").select(1)']) {
    assert.equal(link(code).code,code)
    assert.ok(link(code).globals.some(site => !site.adapter),code)
  }
})

test('guarded expressions execute once and nested checks run from the inside out', () => {
  const code = link('const value = (count(), get()) instanceof (HTMLInputElement) instanceof Node; value;').code
  const binding = /import \{ lookup as (\w+) \} from "\.\/viewport\.js";\s*$/
  const [,alias] = code.match(binding)
  const order = []
  const input = {}
  const result = runInNewContext(code.replace(binding,''),{
    count() { order.push('count') },
    get() { order.push('get'); return input },
    [alias]: {isNode(kind,value) {
      order.push(kind)
      assert.equal(value,kind === 'input' ? input : true)
      return value === input
    }},
  })
  assert.equal(result,false)
  assert.deepEqual(order,['count','get','input','#node'])
})

test('root font reads preserve scalar semantics without exposing a document or computed style object', () => {
  const read = 'getComputedStyle(document.documentElement).fontSize'
  const binding = /import \{ viewport as (\w+) \} from "\.\/viewport\.js";\s*$/
  for (const [source,expected] of [[read,'13.5px'],['window.' + read,'13.5px'],
    ['typeof document !== "undefined" ? parseFloat(' + read + ') || 16 : 16',13.5],
    ['typeof document === "undefined" ? null : window.' + read,'13.5px']]) {
    const out = link(source)
    assert.ok(out.globals.length >= 2 && out.globals.every(s => s.adapter === 'rootFont'),source)
    assert.deepEqual(link(out.code).globals,[])
    const [,name] = out.code.match(binding)
    let reads = 0
    assert.equal(runInNewContext(out.code.replace(binding,''),{
      [name]:{get rootFontSize() { reads++; return '13.5px' }},
    }),expected)
    assert.equal(reads,1)
  }
  const local = 'function local(document,getComputedStyle){return ' + read + '}'
  assert.equal(link(local).code,local)
  assert.deepEqual(link(local).globals,[])
  for (const input of ['getComputedStyle(el).fontSize', 'getComputedStyle(document.documentElement)',
    'getComputedStyle(document.documentElement, "::before").fontSize', 'getComputedStyle(node).columnGap',
    'window.getComputedStyle(document.body).fontSize','getComputedStyle(document.documentElement).color',
    'getComputedStyle?.(document.documentElement).fontSize', 'globalThis.getComputedStyle(element)',
    'typeof document !== "undefined" ? doSomething() : null', 'const style = getComputedStyle',
    'function f(document){return '+read+'}', 'function f(getComputedStyle){return '+read+'}',
    read+' = "12px"', 'delete '+read, read+'++',read+'()']) {
    const out = link(input)
    assert.ok(out.globals.some(s => !s.adapter),input)
    assert.equal(out.code,input)
  }
})

test('media conditions use content bounds in pixels and keep unknown features unsupported', () => {
  const check = parseMediaQuery('print, SCREEN and (min-width: 768.5px) and (max-height: 640px)')
  assert.equal(check(768.5,640), true)
  assert.equal(check(768,640), false)
  assert.equal(check(769,641), false)
  assert.equal(parseMediaQuery('all and (orientation: portrait)')(640,640), true)
  assert.equal(parseMediaQuery('(width: 0), (height: 5px)')(8,5), true)
  for (const query of ['','print and','screen,','(width: 4)','(min-height: -3px)',
    'screen and (min-width: 1em)','(pointer: coarse)','(prefers-color-scheme: dark)',
    '(max-width: 120px), (hover: hover)']) assert.equal(parseMediaQuery(query), null, query)
})

test('guarded media calls are lowered without granting other window access', () => {
  const code = 'if(typeof window==="undefined"||!window.matchMedia) throw Error();' +
    'const q="(min-width: 768px)"; if(typeof window!=="undefined"&&window.matchMedia) use(window.matchMedia(q).matches)'
  const out = link(code)
  assert.equal(out.globals.length,5)
  assert.ok(out.globals.every(s => s.adapter === 'media'))
  assert.deepEqual(link(out.code).globals,[])
  assert.equal(link('function f(window){return window.matchMedia(x)}').globals.length,0)
  assert.equal(link('function f(matchMedia){return matchMedia(x)}').globals.length,0)
  for (const input of ['window.matchMedia("(hover: hover)")', 'window.matchMedia(x)',
    'matchMedia("(min-width: 1px)")','globalThis.matchMedia("(min-width: 1px)")',
    'window.matchMedia()', 'const fn=window.matchMedia', 'window?.matchMedia("(min-width: 1px)")',
    'window.matchMedia = x', 'typeof window', 'window["matchMedia"](x)',
    'if(typeof window!=="undefined"&&window.navigator) use()', 'if(window.matchMedia) use()']) {
    assert.equal(link(input).code,input)
    assert.ok(link(input).globals.some(s => !s.adapter),input)
  }
})

test('GTK drop rejection requires a complete unconditional cancellation pair in the entry', () => {
  const over = 'document.addEventListener("dragover", event => event.preventDefault());'
  const drop = 'document.addEventListener("drop", (e) => e.preventDefault());'
  const pair = over + '\n' + drop
  const policy = source => hostReferences(babel,source,'main.js',{viewport:'./viewport.js'},undefined,true)
  assert.ok(link(pair).globals.every(s => !s.adapter))
  const result = policy(pair)
  assert.deepEqual(result.globals.map(s=>[s.adapter,s.event,s.line]),
    [['rejectDrop','dragover',1],['rejectDrop','drop',2]])
  const binding = /import \{ viewport as (\w+) \} from "\.\/viewport\.js";\s*$/
  const [,name] = result.code.match(binding)
  let installed = 0
  runInNewContext(result.code.replace(binding,''),{[name]:{rejectExternalDrops(){installed++}}})
  assert.equal(installed,1)
  assert.deepEqual(link(result.code).globals,[])
  for (const code of [over, drop, drop + over, over + 'doSomething();' + drop,
    pair + 'run();', 'if (condition) {' + pair + '}', 'const document = local;' + pair,
    pair.replace('event.preventDefault()', 'other.preventDefault()'),
    pair.replace('e.preventDefault()', 'e.preventDefault(1)'),
    pair.replace('e.preventDefault()', '(read(e), e.preventDefault())'),
    pair.replace('e.preventDefault()', 'e?.preventDefault()'),
    pair.replace('(e) =>','async (e) =>'), pair.replace('(e) =>','(e = read()) =>'),
    pair.replace('e.preventDefault()', 'e.preventDefault(), {once:true}'),
    pair.replace('addEventListener','addEventListener?.'),pair.replace('document.', 'window.')]) {
    const out = policy(code)
    assert.equal(out.code,code)
    assert.ok(!out.globals.some(s=>s.adapter==='rejectDrop'),code)
  }
})

test('only direct class operations on the global page surfaces link', () => {
  const local = 'function f(document){document.body.classList.add("demo")}'
  assert.equal(link(local).code,local)
  const source = 'document.body.classList.add(next(), document.documentElement.classList.contains("dark") ? "a" : "b");' +
    'document.body.classList.remove("old"); document.documentElement.classList.toggle("dark",false)'
  const result = link(source)
  assert.equal(result.globals.length,4)
  assert.ok(result.globals.every(s => s.adapter === 'pageClass'))
  assert.deepEqual(link(result.code).globals,[])
  const binding = /import \{ viewport as (\w+) \} from "\.\/viewport\.js";\s*$/
  const [,alias] = result.code.match(binding)
  const calls = []
  const record = name => (...args) => {calls.push([name,...args]);return true}
  runInNewContext(result.code.replace(binding,''),{next(){calls.push(['next']);return 'demo'},
    [alias]:{bodyClasses:{add:record('add'),remove:record('remove')},
      rootClasses:{contains:record('contains'),toggle:record('toggle')}}})
  assert.deepEqual(calls,[['next'],['contains','dark'],['add','demo','a'],['remove','old'],['toggle','dark',false]])
  for (const code of ['document.body.classList.add', 'document.body.classList.value = "x"',
    'document.body.classList?.add("x")','document.body.classList.add?.("x")',
    'document["body"].classList.add("x")','document.body.classList.replace("a","b")',
    'document.documentElement.style.color = "blue"', 'new document.body.classList.add("x")',
    'document.body.classList.add.call(other,"x")','window.document.body.classList.add("x")']) {
    assert.ok(link(code).globals.some(s=>!s.adapter),code)
  }
})

test('focus fallback checks do not expose document roots or replace unrelated expressions', () => {
  const binding = /import \{ lookup as (\w+) \} from "\.\/viewport\.js";\s*$/
  for (const [source,expected] of [
    ['document.activeElement === document.body', true],
    ['document.body !== document.activeElement', false],
    ['[document.documentElement,document.body,null].includes(document.activeElement)', true],
    ['[null,document.body,document.documentElement].includes(document.activeElement)', true],
  ]) {
    const result = link(source)
    assert.ok(result.globals.length >= 2 && result.globals.every(s=>s.adapter === 'focus'),source)
    assert.deepEqual(link(result.code).globals,[])
    const [,name] = result.code.match(binding)
    for (const empty of [true,false]) {
      let reads = 0
      const actual = runInNewContext(result.code.replace(binding,''),{
        [name]: {noFocusedElement() { reads++; return empty }},
      })
      assert.equal(actual,empty ? expected : !expected)
      assert.equal(reads,1)
    }
  }
  const local = 'function f(document){return document.activeElement === document.body || document.hasFocus()}'
  assert.equal(link(local).code,local)
  const activity = link('document.hasFocus(); window.addEventListener("focus",f); window.removeEventListener("blur",b);')
  assert.deepEqual(activity.globals.map(s=>s.adapter),['lookup','event','event'])
  assert.deepEqual(link(activity.code).globals,[])
  for (const code of ['document.hasFocus(1)','document.hasFocus?.()', 'document["hasFocus"]()',
    'document.body.appendChild(el)','document.activeElement === document.documentElement',
    'document.activeElement == document.body','document.body === other', 'document.body === document?.activeElement',
    '[document.documentElement,document.body,null].includes(document.activeElement,1)',
    '[document.body,other,null].includes(document.activeElement)',
    'document.addEventListener("focus",fn)','window.focus()']) {
    assert.ok(link(code).globals.some(s=>!s.adapter),code)
  }
})

test('id lookup and focus are limited to direct reads from the active logical tree', () => {
  const out = link('const a = document.getElementById(id); if (a && a === document.activeElement) a.focus();')
  assert.deepEqual(out.globals.map(x => x.adapter), ['lookup','lookup'])
  assert.equal(link(out.code).globals.length,0)
  for (const input of ['document.activeElement = item', 'document.getElementById.call(x,id)',
      'const lookup = document.getElementById', 'document.getElementById()', 'document?.getElementById(id)',
      'document.getElementById(id)?.scrollIntoView?.()', 'document.body.innerHTML', 'const f = document.hasFocus']) {
    assert.equal(link(input).code, input)
    assert.ok(link(input).globals.some(x => !x.adapter),input)
  }
  assert.equal(link('function local(document){return document.getElementById(id)}').globals.length,0)
})

test('workspace selectors are direct calls with a single argument and supported result operations', () => {
  for (const source of [
    'const el=document.querySelector(name); if (el) el.focus()',
    'document.querySelector("main")?.focus()',
    'document.querySelector("section input")?.select()',
    'document.querySelectorAll("input")[0]?.select()', 'document.querySelectorAll("input").item(0)?.select()',
    'document.querySelector(".row")?.scrollIntoView({block:"end"})',
    'const width=document.querySelector(".row").offsetWidth',
    'const height=document.querySelector(".row")?.offsetHeight',
    'const rows=document.querySelectorAll(".a, .b")',
    'document.querySelectorAll("form .ng-dirty").length > 0',
    'document.querySelectorAll("input").item(1)',
    'document.querySelectorAll("input")[0]',
    'document.querySelectorAll("input")[0]?.focus()',
    'document.querySelectorAll("input").item(1)?.offsetHeight',
    'document.querySelectorAll("input").item(0)?.scrollIntoView({block:"nearest"})',
  ]) {
    const out=link(source)
    assert.deepEqual(out.globals.map(x=>x.adapter),['lookup'],source)
    assert.equal(link(out.code).globals.length,0,source)
    assert.ok(out.code.includes('.querySelector'))
  }
  for (const source of [
    'const query=document.querySelector', 'document.querySelector(...args)', 'document.querySelectorAll()',
    'document.querySelector("x", null)', 'document.querySelector?.("x")','document?.querySelector("x")',
    'document["querySelector"]("input")', 'document.querySelector("input")?.select(false)',
    'document.querySelector("x").offsetHeight = 10','document.querySelector("x").offsetWidth++',
    'document.querySelectorAll("x").length = 1','document.querySelectorAll("x")[0] = other',
    'document.querySelectorAll("x")[member]', 'document.querySelectorAll("x").item',
    'document.querySelectorAll("x").item()', 'document.querySelector("x").focus = fn',
    'document.querySelectorAll("x")[0]?.select', 'document.querySelectorAll("x").item(0)?.select(1)',
    'document.querySelector("x").select = f', 'document.querySelector("x")["select"]()',
    'document.querySelectorAll("x").item(0).innerHTML', 'document.querySelector("x")()',
    'document.querySelectorAll("x")[0]?.scrollIntoView({behavior:"smooth"})',
    'document.querySelector("x").innerHTML', 'document.querySelectorAll("x").focus()',
    'document.querySelector("x").scrollIntoView({behavior:"smooth"})',
  ]) {
    const out=link(source)
    assert.equal(out.code,source)
    assert.ok(out.globals.some(s=>!s.adapter),source)
  }
  assert.equal(link('function read(document){return document.querySelectorAll(q)}').globals.length,0)
})

test('selection calls remain receiver-bound and never turn reads into calls', () => {
  const source = 'const el = field.nativeElement; el?.focus(); el?.select()'
  const out = link(source)
  assert.equal(out.code,source)
  assert.deepEqual(out.globals,[])
  assert.deepEqual(out.selectSites.map(s=>s.key),['select'])
  assert.deepEqual(link('const save = el.select; el.select(1); select();').selectSites,[])
})

test('TypeScript ES2016 optional chains preserve the receiver and blocked operations', () => {
  const ts = createRequire(join(tools,'package.json'))('typescript')
  const emit = source => ts.transpileModule(source,{
    compilerOptions:{target:ts.ScriptTarget.ES2016,module:ts.ModuleKind.ES2020},
  }).outputText
  for (const value of ['document.querySelector("input")', 'document.querySelectorAll("input")[0]',
    'document.querySelectorAll("input").item(0)', 'document.querySelectorAll("input")?.[0]',
    'document.querySelectorAll("input")?.item(0)',
    'document.querySelector("input")?.closest("form")',
    'document.querySelectorAll("input")[0].closest("div")?.closest("form")']) {
    const input = emit(value+'?.select(1)')
    assert.ok(!input.includes('?.'))
    const out = link(input)
    assert.equal(out.code,input)
    assert.match(out.globals[0].reason,/operation select/)
    for (const suffix of ['?.focus()', '?.focus?.()', '.focus?.()', '?.select()', '?.select?.()', '.select?.()',
      '?.offsetHeight', '?.scrollIntoView({block:"nearest"})',
      '?.scrollIntoView?.({block:"nearest"})', '.scrollIntoView?.({block:"nearest"})']) {
      const good = link(emit(value + suffix))
      assert.equal(good.globals[0].adapter,'lookup',good.code)
      assert.equal(link(good.code).globals.length,0)
      if (suffix.includes('scrollIntoView')) assert.deepEqual(good.scrollSites.map(s=>s.block),['nearest'])
      if (suffix.includes('select')) assert.deepEqual(good.selectSites.map(s=>s.key),['select'])
    }
    for (const op of ['?.','.']) {
      const bad = link(emit(value+op+'scrollIntoView?.({behavior:"smooth"})'))
      assert.equal(bad.globals[0].adapter,undefined)
      assert.match(bad.globals[0].reason,/scrollIntoView/)
      assert.match(link(emit(value+op+'select?.(1)')).globals[0].reason,/operation select/)
    }
  }
  const helper = emit('function reveal(row: HTMLElement) { row.scrollIntoView?.({block:"center"}) }')
  const direct = emit('document.getElementById(id)?.scrollIntoView?.({block:"nearest"})')
  assert.deepEqual(link(helper).scrollSites.map(s=>s.block),['center'])
  assert.deepEqual(link(direct).scrollSites.map(s=>s.block),['nearest'])
  for (const altered of [helper.replace('.call(row,','.call(other,'),helper.replace('.call(','.apply('),
      helper.replace('=== null','!== null')]) {
    assert.notEqual(altered,helper)
    assert.deepEqual(link(altered).scrollSites,[])
  }
})

test('scrollIntoView inventory includes helper parameters and preserves optional calls', () => {
  const helper = 'function reveal(row) {\n  row.scrollIntoView?.({block:"center"});\n}'
  const out = link(helper)
  assert.equal(out.code,helper)
  assert.deepEqual(out.globals,[])
  assert.deepEqual(out.scrollSites,[
    {module:'src/main.js',line:2,column:3,key:'scrollIntoView',block:'center'},
  ])
  const ignored = 'const text = "row.scrollIntoView()"; const row = {scrollIntoView(){}}; ' +
    'const method = row.scrollIntoView; /* row.scrollIntoView() */'
  assert.deepEqual(link(ignored).scrollSites,[])
  assert.deepEqual(link('use(value)').scrollSites,[])
  for (const block of ['nearest','start','center','end']) {
    for (const operator of ['.scrollIntoView', '?.scrollIntoView', '.scrollIntoView?.', '?.scrollIntoView?.']) {
      const suffix = '(id)' + operator + '({"block":"' + block + '"});'
      const result = link('document.getElementById' + suffix)
      assert.deepEqual(result.globals.map(s => s.adapter),['lookup'])
      assert.deepEqual(result.scrollSites.map(s => s.block),[block])
      assert.ok(result.code.includes('.getElementById' + suffix))
      babel.parseSync(result.code,{configFile:false,babelrc:false,sourceType:'module'})
      assert.deepEqual(link(result.code).globals,[])
    }
  }
})

test('unreviewed scroll arguments and indirect method access stay unresolved', () => {
  const prefix = 'document.getElementById(id)?.scrollIntoView'
  for (const args of ['', 'opts', 'false', '{}', '{block}', '{block:"other"}', '{behavior:"smooth"}',
    '{block:"center",behavior:"smooth"}', '{block:"end",inline:"nearest"}', '{block:"start",...opts}',
    '{["block"]:"nearest"}', '{block:"end",block:"start"}', '{block:"nearest"}, extra']) {
    const source = prefix + '?.(' + args + ')'
    const out = link(source)
    assert.equal(out.code,source)
    assert.deepEqual(out.scrollSites.map(s => s.block),[null])
    assert.equal(out.globals.length,1)
    assert.equal(out.globals[0].adapter,undefined)
    assert.match(out.globals[0].reason,/scrollIntoView/)
  }
  for (const source of [prefix, prefix + '.call(row,{block:"center"})',
    'document.getElementById(id)["scrollIntoView"]({block:"start"})']) {
    const out = link(source)
    assert.equal(out.code,source)
    assert.deepEqual(out.scrollSites,[])
    assert.ok(out.globals.some(s => !s.adapter))
  }
})

test('only notifications for structural changes can be linked without mutation records', () => {
  const source = 'const o = new MutationObserver(() => { if (document.getElementById("row")) o.disconnect() });' +
    'o.observe(document.body,{subtree:true,childList:true});'
  const out = link(source)
  assert.deepEqual(out.globals.map(x => x.adapter),['children','lookup','children'])
  assert.equal(link(out.code).globals.length,0)
  assert.doesNotMatch(out.code,/MutationObserver|document\.body|\.observe\(/)
  const group = link(source.replace('o.observe','(o.observe)'))
  babel.parseSync(group.code,{configFile:false,babelrc:false,sourceType:'module'})
  assert.match(group.code,/o\.start\(\)/)
  assert.equal(link(group.code).globals.length,0)
  for (const input of [source.replace('() =>','records =>'), source.replace('() =>','function ()'),
    source.replace('subtree:true','attributes:true'),source.replace('childList:true','childList:false'),
    source.replace('childList:true','childList:true,characterData:true'),
    source.replace('document.body','el'), source + 'use(o)', source + 'o.takeRecords()',
    source.replace('const o','let o'), source.replace('o.observe','o.observe?.'),
    'const C = MutationObserver', 'globalThis.MutationObserver',
    'function wrap(document){' + source + '}']) {
    assert.ok(link(input).globals.some(x => !x.adapter),input)
    assert.ok(!link(input).globals.some(x => x.adapter === 'children'),input)
  }
})

test('only directly called unbound timers are linked, including in nested scopes', () => {
  const code = [
    'function local(window, setInterval) { window.setTimeout(1); setInterval(2); }',
    'function f(_nativeTimers, setTimeout) { return window.setTimeout(setTimeout, 4); }',
    'function g(globalThis) { globalThis.setTimeout(3); }',
    'const text = "window.setTimeout";',
    'window.clearTimeout(window.setTimeout(fn, 10));',
    'clearInterval(globalThis.setInterval(fn));',
    String.raw`w\u0069ndow.clearInterval(3);`
  ].join('\n')
  const out = link(code)
  assert.deepEqual(out.timerCalls.map(s => s.key), ['window.setTimeout', 'window.clearTimeout',
    'window.setTimeout', 'clearInterval', 'globalThis.setInterval', 'window.clearInterval'])
  assert.equal(out.globals.length, 4)
  assert.ok(out.globals.every(s => s.adapter === 'timer'))
  assert.equal(out.globals[0].line, 2)
  assert.match(out.code, /local\(window, setInterval\) { window\.setTimeout\(1\); setInterval\(2\); }/)
  assert.match(out.code, /globalThis\.setTimeout\(3\)/)
  assert.match(out.code, /"window\.setTimeout"/)
  assert.doesNotMatch(out.code, /_nativeTimers\.setTimeout/)
  assert.equal(link(out.code).timerCalls.length, 0)
  assert.equal(link(out.code).globals.length, 0)
})

test('do not convert member reads, writes, other receivers, optional or computed calls', () => {
  const code = [
    'window.setTimeout = fn; const x = window.clearInterval;',
    'window?.setTimeout(fn); window.clearTimeout?.(id); window["setTimeout"](fn);',
    'const {setInterval} = window; new window.setTimeout(fn);',
    'window.other.setTimeout(fn); window.setInterval.call(null, fn);',
    'document.setTimeout(fn); ipc.clearTimeout(id);',
  ].join('\n')
  const out = link(code)
  assert.equal(out.code,code)
  assert.equal(out.globals.length,11)
  assert.ok(out.globals.every(s => s.adapter === undefined))
  assert.deepEqual(out.timerCalls,[])
})

test('parenthesized receivers still produce valid JavaScript', () => {
  const out = link('(window).setTimeout(fn, 1); ((globalThis)).clearTimeout(id); (window.clearInterval)(2);')
  assert.equal(out.timerCalls.length, 3)
  assert.equal(link(out.code).globals.length, 0)
})

test('reject detached timer references, aliases and indirect global calls', () => {
  assert.deepEqual(link('typeof globalThis !== "undefined"').globals, [])
  assert.equal(link('globalThis.globalThis.clearTimeout(id)').globals.length, 1)
  for (const code of ['const later = setInterval;', 'const cancel = globalThis.clearTimeout;',
    'globalThis["setInterval"](fn);', 'globalThis.setTimeout?.(fn);', 'clearInterval?.(1);',
    'globalThis[method](fn);', 'const host = globalThis;', 'globalThis.window.setTimeout(fn);']) {
    const out = link(code)
    assert.equal(out.code, code)
    assert.equal(out.globals.length, 1, code)
    assert.equal(out.globals[0].adapter, undefined)
    assert.deepEqual(out.timerCalls, [])
  }
})

test('tsconfig aliases named rxjs cannot grant access to native targets', () => {
  const ts = createRequire(join(tools,'package.json'))('typescript')
  const edge = {kind:'import-statement',original:'rxjs',path:'node_modules/rxjs/dist/esm/index.js'}
  const inputs = {
    'aot/page.js':{imports:[edge]},
    'aot/alias.js':{imports:[{...edge,path:'aot/rxjs.js'}]},
    'aot/other.js':{imports:[{...edge,path:'node_modules/rxjs-local/index.js'}]},
    'aot/dynamic.js':{imports:[{...edge,kind:'dynamic-import'}]},
    'aot/external.js':{imports:[{...edge,external:true}]},
    'node_modules/library/main.js':{imports:[edge]},
  }
  const dir = mkdtempSync(join(tools,'rxjs-resolution-'))
  const source = join(dir,'source')
  const options = {moduleResolution:ts.ModuleResolutionKind.Bundler,baseUrl:source}
  const resolveEdges = () => [...rxjsImporters(inputs,{tools,aot:join(tools,'aot'),source,ts,options})]
  try {
    mkdirSync(source)
    assert.deepEqual(resolveEdges(),['page.js'])
    // A declaration with a JS implementation may leave no AOT module.
    // esbuild would then fall back to the package despite TS paths.
    writeFileSync(join(source,'local.js'),'export function fromEvent() {}')
    writeFileSync(join(source,'local.d.ts'),'export declare function fromEvent(...args: any[]): void;')
    options.paths = {rxjs:['./local.js']}
    assert.deepEqual(resolveEdges(),[])
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
})

test('RxJS links only the target of a bound fromEvent with a supported literal event', () => {
  const rx = source => hostReferences(babel,source,'main.js',{viewport:'./viewport.js'},undefined,false,true)
  const prefix = 'import {fromEvent as listen} from "rxjs"; '
  const code = prefix + [
    'listen(window,"resize").pipe(adapt);', 'listen(window,"focus");', 'listen(window,"blur");',
    'listen(window,"scroll");', 'listen(document,"keyup");', 'listen(window,"mousedown");',
    'function local(window) { return listen(window,"focus") }',
  ].join('\n')
  const out = rx(code)
  assert.deepEqual(out.globals.map(s=>s.event),['resize','focus','blur','scroll','keyup','mousedown'])
  assert.ok(out.globals.every(s=>s.adapter==='event' && s.rxjs))
  assert.deepEqual(out.globals.filter(s=>s.subscribes).map(s=>s.event),['scroll'])
  assert.match(out.code,/listen\(\w+,"resize"\)\.pipe\(adapt\)/)
  assert.ok(out.code.includes('function local(window) { return listen(window,"focus") }'))
  assert.match(out.code,/import \{ documentEvents as \w+ \}/)
  assert.deepEqual(rx(out.code).globals,[])
  assert.equal(link(code).code,code,'a bare specifier alone cannot establish the package identity')
  for (const input of [
    'function listen(){} listen(window,"focus")',
    'import {fromEvent as listen} from "./local.js"; listen(window,"focus")',
    'import {of as listen} from "rxjs"; listen(window,"focus")',
    ...['function f(listen){listen(window,"focus")}', 'listen = other; listen(window,"focus")',
      'listen(window,event)', 'listen?.(window,"resize")', 'listen("focus",window)',
      'listen(document,"focus")', 'listen(window,"pointerup")', 'listen(window,"resize",select)',
      'listen(document,"keyup",{capture:true})', 'listen(window,...args)',
    ].map(body=>prefix+body),
  ]) {
    const rejected = rx(input)
    assert.equal(rejected.code,input)
    assert.equal(rejected.globals.length,1,input)
    assert.equal(rejected.globals[0].adapter,undefined,input)
  }
})

test('only size reads and explicit resize subscriptions can use the native viewport', () => {
  for (const code of ['window.innerWidth = 0;', 'window.innerHeight++;', 'delete window.innerHeight;',
    'for (window.innerHeight of values) {}', '[window.innerWidth] = size;', '({w:window.innerWidth}=size);',
    'window.addEventListener(topic, fn);', 'window.addEventListener("drop", fn);',
    'window.removeEventListener("mousemove", fn);', 'window?.innerWidth;', 'window["innerWidth"];',
    'const {innerWidth} = window;', 'window.innerHeight();', 'window.innerWidth ||= 30;']) {
    const out = link(code)
    assert.equal(out.code, code)
    assert.equal(out.globals.length, 1, code)
    assert.equal(out.globals[0].adapter, undefined)
  }
  const code = 'function f(window) {return window.innerWidth} (window).addEventListener("resize", fn);' +
    'window.setTimeout(() => { fn(window.innerHeight) }, window.innerWidth);'
  const out = link(code)
  assert.deepEqual(out.globals.map(s => s.adapter), ['viewport','timer','viewport','viewport'])
  assert.match(out.code, /return window\.innerWidth/)
  assert.equal(link(out.code).globals.length,0)
})

test('window scroll subscriptions and properties share the event adapter', () => {
  const scoped = 'function local(window) { window.onscroll = cb; window.addEventListener("scroll",cb); }'
  const out = link('const old = window.onscroll; window.onscroll = cb; window.onscroll = null; ' +
    'window.addEventListener("scroll",cb,{once:true}); window.removeEventListener("scroll",cb); ' + scoped)
  assert.deepEqual(out.globals.map(s => s.key),[
    'window.onscroll','window.onscroll','window.onscroll','window.addEventListener','window.removeEventListener',
  ])
  assert.ok(out.globals.every(s => s.adapter === 'event' && s.event === 'scroll'))
  assert.deepEqual(out.globals.filter(s => s.subscribes).map(s => s.key),['window.onscroll','window.addEventListener'])
  assert.deepEqual(out.scrollSites,[])
  assert.ok(out.code.includes(scoped))
  babel.parseSync(out.code,{configFile:false,babelrc:false,sourceType:'module'})
  assert.deepEqual(link(out.code).globals,[])
  for (const source of ['document.onscroll = cb', 'document.addEventListener("scroll",cb)',
    'window.onscroll ||= cb', 'delete window.onscroll', 'window.onscroll?.(event)',
    'window["onscroll"] = cb', 'window.addEventListener("scrollend",cb)']) {
    const failed = link(source)
    assert.equal(failed.code,source)
    assert.ok(failed.globals.some(s => !s.adapter))
  }
})

test('direct window properties and subscriptions preserve binding and reject unrelated events', () => {
  const out = link('window.onmousedown = fn; window.onmouseup = null; document.addEventListener("keyup", fn);' +
    'window.removeEventListener("mouseup", fn); const previous = window.onmousedown;' +
    'function local(document){document.addEventListener("mouseup",fn)}')
  assert.deepEqual(out.globals.map(s => s.event),['mousedown','mouseup','keyup','mouseup','mousedown'])
  assert.ok(out.globals.every(s => s.adapter === 'event'))
  assert.match(out.code,/function local\(document\)\{document\.addEventListener/)
  assert.deepEqual(link(out.code).globals,[])
  for (const code of ['window.onkeypress = fn;', 'window.ontouchstart = fn;',
    'document.onmousedown = fn;', 'window.onmousedown ||= fn;', 'delete window.onmouseup;',
    'document.addEventListener("dragover", fn);', 'document.addEventListener("drop", e=>e.preventDefault());',
    'document.addEventListener(name, fn);', 'document.setTimeout(fn);']) {
    const result=link(code)
    assert.equal(result.code,code)
    assert.equal(result.globals.length,1)
    assert.equal(result.globals[0].adapter,undefined)
  }
  assert.equal(link('document.addEventListener("drop", fn);').globals[0].event,'drop')
})
