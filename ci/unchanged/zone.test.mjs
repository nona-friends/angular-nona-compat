import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {basename, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'
import {files, planFor} from './preload-fixture.mjs'

const tools = resolve(process.argv[2] ?? 'out/desktop-tools')
const require = createRequire(join(tools, 'package.json'))
const cli = process.argv[3] && !process.argv[3].startsWith('--') ? resolve(process.argv[3]) :
  join(tools, 'node_modules/angular-nona-compat/workspace-cli.mjs')
const elf = process.argv.includes('--elf')
const memory = fileURLToPath(new URL('./memory.mjs', import.meta.url))

test('original zone.js import, NgModule bootstrap and asynchronous Angular change detection', () => {
  const fixture = mkdtempSync(join(tools, 'zone-test-'))
  const client = join(fixture, 'client')
  const output = elf ? join(tools, 'zone-native') : fixture + '-build'
  const versions = Object.fromEntries(['typescript', '@angular/core', '@angular/compiler', '@angular/compiler-cli',
    '@angular/platform-browser', 'zone.js'].map(name => ['node_modules/' + name,
    {version: require(name + '/package.json').version}]))
  const config = {
    ...files,
    'angular.json': {projects: {normal: {projectType: 'application', architect: {
      build: {options: {browser: 'src/main.ts', tsConfig: 'tsconfig.json'}},
    }}}},
    'package.json': {name: 'normal', private: true},
    'package-lock.json': {packages: versions},
    'tsconfig.json': {compilerOptions: {module: 'ESNext', target: 'ES2022', strict: true, types: [],
      moduleResolution: 'bundler', experimentalDecorators: true, skipLibCheck: true},
      files: ['src/main.ts'], angularCompilerOptions: {strictTemplates: true}},
    'src/main.ts': [
      'import {provideZoneChangeDetection} from "@angular/core";',
      'import {platformBrowser} from "@angular/platform-browser";',
      'import {AppModule} from "./app.module";',
      'declare const shell: {flags:{preview:boolean}};',
      'if (!shell.flags.preview) throw Error("Unexpected preload value");',
      'const id = window.setTimeout(() => { throw Error("Cancelled timeout") }, 0);',
      'if (!Number.isInteger(id) || id <= 0) throw Error("Expected a numeric timer id");',
      'clearInterval(id);',
      'if ((globalThis as any).rejectBootstrap) {',
      '  window.setInterval(() => { throw Error("Interval survived rejection") }, 60000);',
      '  void platformBrowser().bootstrapModule(class NoRoot {}).catch(error => (globalThis as any).rejected = error.message);',
      '} else {',
      '  void platformBrowser().bootstrapModule(AppModule, {applicationProviders:[provideZoneChangeDetection(' +
        (process.argv.includes('--coalesce') ? '{eventCoalescing: true}' : '') + ')]});',
      '}',
    ].join('\n'),
    'src/app.module.ts': [
      'import "zone.js";',
      'import {ApplicationRef, Component, HostListener, inject, NgModule, NgZone, Renderer2} from "@angular/core";',
      'import {BrowserModule} from "@angular/platform-browser";',
      'import {fromEvent as listen} from "rxjs";',
      'import {takeUntilDestroyed} from "@angular/core/rxjs-interop";',
      '@Component({standalone:false, selector:"app-root", templateUrl:"./page.html"})',
      'class Page { count = 0; active = NgZone.isInAngularZone();',
      '  private timer = window.setInterval(() => { throw Error("Test exceeded time limit") }, 60000);',
      '  private pending?: number;',
      '  presses = 0; releases = 0; local = 0; global = 0; escapes = 0;',
      '  point = "";',
      '  mediaZones: boolean[] = [];',
      '  resizeZones: boolean[] = [];',
      '  scene = "";',
      '  textPress(e: MouseEvent){',
      '    this.scene = [e.button,e.buttons,e.clientX,e.clientY,(e.target as Node).nodeType,e.target===e.currentTarget].join(",");',
      '    e.stopPropagation();',
      '  }',
      '  mouse(e: MouseEvent) { this.local++; this.point = [e.button,e.buttons,e.clientX,e.clientY,e.shiftKey,e.ctrlKey].join(","); }',
      '  @HostListener("window:mousedown") press(){ NgZone.assertInAngularZone(); this.global++ }',
      '  width = window.innerWidth; height = window.innerHeight; direct = 0; angular = 0; once = 0;',
      '  private sized = (event: Event) => {',
      '    NgZone.assertInAngularZone();',
      '    if (event.type !== "resize" || !event.target || event.target !== event.currentTarget) throw Error("Bad resize");',
      '    this.direct++; this.width = window.innerWidth; this.height = window.innerHeight;',
      '  };',
      '  @HostListener("window:resize") changed(){ NgZone.assertInAngularZone(); this.angular++ }',
      '  constructor(){',
      '    if ((globalThis as any).failClose) inject(ApplicationRef).onDestroy(() => { throw Error("Close failure") });',
      '    const aborted = new AbortController();',
      '    const zone = inject(NgZone);',
      '    const sizes = listen(window,"resize").pipe(takeUntilDestroyed());',
      '    const recordResize = () => this.resizeZones.push(NgZone.isInAngularZone());',
      '    sizes.subscribe(recordResize);',
      '    zone.runOutsideAngular(() => sizes.subscribe(recordResize));',
      '    const inside = window.matchMedia("(min-width: 768px)");',
      '    const outside = window.matchMedia("(min-width: 768px)");',
      '    const record = () => this.mediaZones.push(NgZone.isInAngularZone());',
      '    const stale = () => { throw Error("Stale media handler"); };',
      '    zone.runOutsideAngular(() => { inside.onchange = stale; });',
      '    inside.onchange = record;',
      '    outside.onchange = stale;',
      '    zone.runOutsideAngular(() => { outside.onchange = record; });',
      '    document.addEventListener("mousedown", e => e.preventDefault(), {passive:true});',
      '    document.addEventListener("mousedown", e => {',
      '      if (e.defaultPrevented) throw Error("Passive cancellation was honored");',
      '      e.preventDefault();',
      '      if (!e.defaultPrevented) throw Error("Cancellation not restored");',
      '    });',
      '    window.onmousedown = () => { throw Error("Stale handler") };',
      '    window.onmousedown = () => { NgZone.assertInAngularZone(); this.presses++ };',
      '    window.onmouseup = function finish(this: GlobalEventHandlers, e: MouseEvent){',
      '      if (this.onmouseup !== finish || !Object.is(e.currentTarget, this)) throw Error("Wrong handler target");',
      '      if ((globalThis as any).finished) throw Error("Handler survived removal");',
      '      (globalThis as any).finished = true;',
      '      this.onmouseup = null;',
      '    };',
      '    const release = () => { NgZone.assertInAngularZone(); this.releases++ };',
      '    window.addEventListener("mouseup", release); window.addEventListener("mouseup", release);',
      '    document.addEventListener("keyup", event => {',
      '      NgZone.assertInAngularZone(); if (event.key === "Escape") this.escapes++;',
      '    });',
      '    window.addEventListener("resize", this.sized); window.addEventListener("resize", this.sized);',
      '    window.addEventListener("resize", () => this.once++, {once:true});',
      '    const removed = () => { throw Error("Removed resize listener") };',
      '    window.addEventListener("resize", removed); window.removeEventListener("resize", removed);',
      '    window.addEventListener("resize", removed, {signal:aborted.signal}); aborted.abort();',
      '    const renderer = inject(Renderer2);',
      '    const cancel = renderer.listen("window", "resize.prevent.stop", () => { cancel(); stop(); });',
      '    const stop = renderer.listen("window", "resize", removed);',
      '    window.addEventListener("resize", function self(this: Window, event: Event){',
      '      if (event.currentTarget !== this || event.defaultPrevented) throw Error("Invalid window target");',
      '      this.removeEventListener("resize", self);',
      '      if (this.innerWidth !== window.innerWidth) throw Error("Wrong viewport");',
      '      (globalThis as any).sizes = ((globalThis as any).sizes ?? 0) + 1;',
      '      if ((globalThis as any).sizes !== 1) throw Error("Resize listener was retained");',
      '    });',
      '  }',
      '  private owned = window.setTimeout(() => { throw Error("Timer survived close") }, 60000);',
      '  increment(){',
      '    NgZone.assertInAngularZone();',
      '    if ((globalThis as any).Zone.currentTask?.type !== "eventTask") throw Error("Expected eventTask");',
      '    Promise.resolve().then(() => {',
      '      NgZone.assertInAngularZone();',
      '      window.clearTimeout(this.pending);',
      '      this.pending = window.setTimeout(() => { throw Error("Stale timeout") }, 0);',
      '      window.clearTimeout(this.pending);',
      '      this.pending = window.setTimeout((n: number) => { NgZone.assertInAngularZone(); this.count += n }, 0, 1);',
      '    });',
      '  }',
      '  ngOnDestroy(){ window.clearInterval(this.timer); (globalThis as any).destroyed = ((globalThis as any).destroyed ?? 0) + 1 } }',
      '@NgModule({declarations:[Page], imports:[BrowserModule], bootstrap:[Page]}) export class AppModule {}',
    ].join('\n'),
    'src/page.html': '<button (mousedown)="mouse($event)" (click)="increment()">Count {{ count }}</button>' +
      '<div (mousedown)="textPress($event)">In zone {{ active }}</div><p>Point {{ point }}</p>' +
      '<p>Events {{ local }} / {{ presses }} / {{ releases }} / {{ global }} / {{ escapes }}</p>' +
      '<p>Size {{ width }}x{{ height }} / {{ direct }} / {{ angular }} / {{ once }}</p>',
  }
  try {
    mkdirSync(join(client, 'src'), {recursive:true})
    for (const [path, value] of Object.entries(config)) {
      writeFileSync(join(client, path), typeof value === 'string' ? value : JSON.stringify(value))
    }
    const plan = join(fixture,'preload.json')
    writeFileSync(plan, JSON.stringify(planFor(files)))
    const snapshot = () => readdirSync(client,{recursive:true,withFileTypes:true}).map(item =>
      [item.parentPath,item.name,item.isDirectory() ? null : readFileSync(join(item.parentPath,item.name),'utf8')]).sort()
    const before = snapshot()
    const build = spawnSync(process.execPath, [cli, client, basename(output), '--preload-plan', plan, ...elf ? ['--elf'] : []],
      {cwd: tools, encoding:'utf8', timeout:elf ? 1000000 : 60000})
    assert.deepEqual(snapshot(),before)
    assert.equal(build.status, 0, build.stderr.slice(-1600))
    const proof = JSON.parse(readFileSync(join(output,'native.json'), 'utf8'))
    const graph = JSON.parse(readFileSync(join(output,'inspection.json'), 'utf8'))
    assert.deepEqual(proof.timerCalls, graph.timerCalls)
    assert.deepEqual(proof.preload,graph.preload)
    assert.equal(proof.preload.fields['shell.flags.preview'].value, true)
    assert.equal(proof.preloadSites.length, 1)
    assert.equal(proof.preloadSites[0].key, 'shell.flags.preview')
    assert.match(readFileSync(join(output,'aot/src/main.js'), 'utf8'), /shell\.flags\.preview/)
    assert.ok(proof.application.every(name => !/(?:preload|exports|flags|build)\.js$/.test(name)))
    assert.ok(proof.dependencies.every(name => !name.includes('node_modules/electron/')))
    assert.equal(proof.viewportSites.length, 12)
    assert.deepEqual(proof.eventSites.map(site => site.event),[
      'resize',
      'mousedown','mousedown','mousedown','mousedown','mouseup','mouseup','mouseup','keyup',
    ])
    assert.ok(proof.viewportSites.every(site => site.adapter === 'viewport'))
    assert.equal(proof.eventSites[0].rxjs,true)
    assert.equal(proof.timerCalls.length, 10)
    assert.equal(graph.globals.filter(site => site.adapter === 'timer').length, 9)
    assert.match(readFileSync(join(output,'aot/src/main.js'), 'utf8'), /window\.setTimeout/)
    assert.equal(proof.versions['zone.js'], versions['node_modules/zone.js'].version)
    assert.deepEqual(proof.skippedPolyfills, [])
    assert.ok(proof.dependencies.includes('node_modules/zone.js/fesm2015/zone.js'))
    if (elf) assert.match(proof.elf.sha256, /^[0-9a-f]{64}$/)
    for (const scenario of ['zone','reject','close-error']) {
      const run = spawnSync(process.execPath, [memory, scenario], {cwd: output, encoding:'utf8', timeout:15000})
      assert.ifError(run.error)
      assert.equal(run.status, 0, run.stderr.slice(-1800))
      console.log(run.stdout)
    }
    if (process.argv.includes('--keep')) console.log('Target ' + basename(output))
  } finally {
    if (!elf && !process.argv.includes('--keep')) rmSync(output, {recursive:true, force:true})
    rmSync(fixture, {recursive:true, force:true})
  }
})
