import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import {hostReferences} from '../../aot-graph.mjs'

const tools = resolve(process.argv[2] ?? 'out/desktop-tools')
const babel = createRequire(join(tools,'package.json'))('@babel/core')
const link = source => hostReferences(babel, source, 'src/main.js', {timers:'./timers.js',viewport:'./viewport.js'})

test('id lookup and focus are limited to direct reads from the active logical tree', () => {
  const out = link('const a = document.getElementById(id); if (a && a === document.activeElement) a.focus();')
  assert.deepEqual(out.globals.map(x => x.adapter), ['lookup','lookup'])
  assert.equal(link(out.code).globals.length,0)
  for (const input of ['document.activeElement = item', 'document.getElementById.call(x,id)',
      'const lookup = document.getElementById', 'document.getElementById()', 'document?.getElementById(id)',
      'document.getElementById(id)?.scrollIntoView?.()', 'document.body.innerHTML', 'document.hasFocus()']) {
    assert.equal(link(input).code, input)
    assert.ok(link(input).globals.some(x => !x.adapter),input)
  }
  assert.equal(link('function local(document){return document.getElementById(id)}').globals.length,0)
})

test('ES2016 lookup receivers keep unsupported operations visible before native linking', () => {
  const ts = createRequire(join(tools,'package.json'))('typescript')
  const emit = suffix => ts.transpileModule('document.getElementById(id)' + suffix,{
    compilerOptions:{target:ts.ScriptTarget.ES2016,module:ts.ModuleKind.ES2020},
  }).outputText
  for (const suffix of ['?.scrollIntoView({block:"nearest"})','?.scrollIntoView?.({block:"nearest"})',
    '.scrollIntoView?.({block:"nearest"})','?.scrollIntoView?.({behavior:"smooth"})',
    '?.select()', '?.select?.()', '?.[key]()', '?.focus', '?.()']) {
    const input = emit(suffix)
    assert.ok(!input.includes('?.'))
    const out = link(input)
    assert.equal(out.globals.length,1)
    assert.equal(out.globals[0].adapter,undefined,input)
    assert.match(out.globals[0].reason,/unsupported getElementById result operation/)
    assert.equal(out.code,input)
  }
  for (const suffix of ['', '?.focus()', '?.focus?.()', '.focus?.()']) {
    const out = link(emit(suffix))
    assert.equal(out.globals[0].adapter,'lookup',out.code)
    assert.equal(link(out.code).globals.length,0)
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

test('direct window properties and subscriptions preserve binding and reject unrelated events', () => {
  const out = link('window.onmousedown = fn; window.onmouseup = null; document.addEventListener("keyup", fn);' +
    'window.removeEventListener("mouseup", fn); const previous = window.onmousedown;' +
    'function local(document){document.addEventListener("mouseup",fn)}')
  assert.deepEqual(out.globals.map(s => s.event),['mousedown','mouseup','keyup','mouseup','mousedown'])
  assert.ok(out.globals.every(s => s.adapter === 'event'))
  assert.match(out.code,/function local\(document\)\{document\.addEventListener/)
  assert.deepEqual(link(out.code).globals,[])
  for (const code of ['window.onscroll = fn;', 'window.onkeypress = fn;', 'window.ontouchstart = fn;',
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
