import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import {hostReferences} from '../../aot-graph.mjs'

const tools = resolve(process.argv[2] ?? 'out/desktop-tools')
const babel = createRequire(join(tools,'package.json'))('@babel/core')
const link = source => hostReferences(babel, source, 'src/main.js', {timers:'./timers.js',viewport:'./viewport.js'})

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

test('a resize subscription can test window availability without claiming browser support', () => {
  const condition = 'if (typeof window !== "undefined")'
  const setup = 'this.lifetime = new AbortController(); this.sync();'
  const subscribe = 'window.addEventListener("resize", this.sync.bind(this), {signal:this.lifetime.signal});'
  const simple = 'window.addEventListener("resize", update);'
  for (const body of [simple, '{' + setup + subscribe + '}']) {
    const code = condition + body
    const out = link(code)
    assert.deepEqual(out.globals.map(s => [s.adapter,!!s.guard]), [['viewport',true],['viewport',false]])
    assert.deepEqual(hostReferences(babel,code,'src/main.js').globals, out.globals)
    assert.match(out.code, /typeof _nativeViewport\w* !== "undefined"/)
    assert.equal(link(out.code).globals.length,0)
  }
  for (const code of ['typeof window', 'if (typeof window === "undefined") ' + simple,
    condition + ' { openBrowser(); ' + simple + ' }', condition + simple + ' else fallback();',
    condition + ' { ' + setup.replace('sync','other') + subscribe + ' }',
    condition + ' { ' + setup + subscribe.replace('lifetime','other') + ' }',
    condition + ' { ' + setup + subscribe.replace('resize','click') + ' }',
    condition + ' { ' + setup + subscribe.replace('bind(this)','bind(other)') + ' }',
    'function f(AbortController){' + condition + '{' + setup + subscribe + '}}',
    condition + ' { let window = target; ' + simple + ' }',
    condition + ' { window.addEventListener(topic, update); }']) {
    const out = link(code)
    assert.ok(out.globals.some(s => s.key === 'window' && !s.adapter), code)
    assert.match(out.code, /typeof window/, code)
  }
  const local = 'function f(window) { ' + condition + simple + ' }'
  assert.equal(link(local).code,local)
})

test('only size reads and explicit resize subscriptions can use the native viewport', () => {
  for (const code of ['window.innerWidth = 0;', 'window.innerHeight++;', 'delete window.innerHeight;',
    'for (window.innerHeight of values) {}', '[window.innerWidth] = size;', '({w:window.innerWidth}=size);',
    'window.addEventListener(topic, fn);', 'window.addEventListener("drop", fn);',
    'window.removeEventListener("mousedown", fn);', 'window?.innerWidth;', 'window["innerWidth"];',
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
