import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {basename, dirname, join, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'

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
      'const id = window.setTimeout(() => { throw Error("Cancelled timeout") }, 0);',
      'if (!Number.isInteger(id) || id <= 0) throw Error("Expected a numeric timer id");',
      'clearInterval(id);',
      'if ((globalThis as any).rejectBootstrap) {',
      '  window.setInterval(() => { throw Error("Interval survived rejection") }, 60000);',
      '  void platformBrowser().bootstrapModule(class NoRoot {}).catch(error => (globalThis as any).rejected = error.message);',
      '} else {',
      '  void platformBrowser().bootstrapModule(AppModule, {applicationProviders:[provideZoneChangeDetection(' +
        (process.argv.includes('--coalesce') ? '{eventCoalescing: true}' : '') + ')]})',
      '    .then(ref => { (globalThis as any).testModule = ref; }, error => {',
      '      if (!(globalThis as any).failWindow) throw error;',
      '      (globalThis as any).startupError = error.message;',
      '    });',
      '}',
    ].join('\n'),
    'src/app.module.ts': [
      'import "zone.js";',
      'import {ApplicationRef, Component, ENVIRONMENT_INITIALIZER, HostListener, inject, NgModule, NgZone, Renderer2} from "@angular/core";',
      'import {BrowserModule} from "@angular/platform-browser";',
      '@Component({standalone:false, selector:"app-root", templateUrl:"./page.html"})',
      'class Page { count = 0; active = NgZone.isInAngularZone();',
      '  private timer = window.setInterval(() => { throw Error("Test exceeded time limit") }, 60000);',
      '  private pending?: number;',
      '  width = window.innerWidth; height = window.innerHeight; direct = 0; angular = 0; once = 0;',
      '  private sized = (event: Event) => {',
      '    NgZone.assertInAngularZone();',
      '    if (event.type !== "resize" || !event.target || event.target !== event.currentTarget) throw Error("Bad resize");',
      '    this.direct++; this.width = window.innerWidth; this.height = window.innerHeight;',
      '  };',
      '  @HostListener("window:resize") changed(){ NgZone.assertInAngularZone(); this.angular++ }',
      '  guarded = 0; private lifetime?: AbortController;',
      '  measure(){ NgZone.assertInAngularZone(); this.guarded++; }',
      '  constructor(){',
      '    if (typeof window !== "undefined") {',
      '      this.lifetime = new AbortController();',
      '      this.measure();',
      '      window.addEventListener("resize", this.measure.bind(this), {signal:this.lifetime.signal});',
      '    }',
      '    if ((globalThis as any).failClose && !(globalThis as any).failFactory) failOnClose();',
      '    const aborted = new AbortController();',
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
      '  stop(){ (globalThis as any).testModule.destroy(); }',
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
      '  ngOnDestroy(){',
      '    this.lifetime?.abort();',
      '    window.clearInterval(this.timer);',
      '    window.setTimeout(() => { throw Error("Destroy hook timer survived teardown") }, 60000);',
      '    const count = ((globalThis as any).destroyed ?? 0) + 1;',
      '    (globalThis as any).destroyed = count;',
      '    console.log("PASS zone destroy " + this.count + " " + count);',
      '  } }',
      'function failOnClose(){ inject(ApplicationRef).onDestroy(() => { throw Error("Close failure") }); }',
      '@NgModule({declarations:[Page], imports:[BrowserModule], bootstrap:[Page], providers:[',
      '  {provide:ENVIRONMENT_INITIALIZER, multi:true, useFactory: () => {',
      '    if ((globalThis as any).failFactory) failOnClose();',
      '    return () => {};',
      '  }}]}) export class AppModule {}',
    ].join('\n'),
    'src/page.html': '<button (click)="increment()">Count {{ count }}</button><p>In zone {{ active }}</p>' +
      '<p>Size {{ width }}x{{ height }} / {{ direct }} / {{ angular }} / {{ once }}</p>' +
      '<p>Guarded {{ guarded }}</p><button (click)="stop()">Destroy module</button>',
  }
  try {
    mkdirSync(join(client, 'src'), {recursive:true})
    for (const [path, value] of Object.entries(config)) {
      writeFileSync(join(client, path), typeof value === 'string' ? value : JSON.stringify(value))
    }
    const snapshot = root => readdirSync(root,{recursive:true,withFileTypes:true}).map(entry => {
      const file = join(entry.parentPath,entry.name)
      assert.ok(entry.isDirectory() || entry.isFile())
      return [relative(root,file),entry.isDirectory() ? null : readFileSync(file)]
    }).sort(([a],[b]) => a.localeCompare(b))
    const original = snapshot(client)
    const plain = join(fixture,'ordinary')
    const compiler = require.resolve('@angular/compiler-cli/package.json')
    const ngc = join(dirname(compiler),JSON.parse(readFileSync(compiler,'utf8')).bin.ngc)
    const baseline = spawnSync(process.execPath,[ngc,'-p','tsconfig.json','--rootDir','.','--outDir',plain],
      {cwd:client,encoding:'utf8',timeout:60000})
    assert.deepEqual(snapshot(client),original)
    assert.equal(baseline.status,0,baseline.stderr)
    const build = spawnSync(process.execPath, [cli, client, basename(output), ...elf ? ['--elf'] : []],
      {cwd: tools, encoding:'utf8', timeout:elf ? 1000000 : 60000})
    assert.deepEqual(snapshot(client),original)
    assert.equal(build.status, 0, build.stderr.slice(-1600))
    assert.deepEqual(snapshot(join(output,'aot')),snapshot(plain))
    assert.match(readFileSync(join(plain,'src/app.module.js'),'utf8'), /typeof window !== "undefined"/)
    console.log('PASS unmodified input and identical ngc output before native linking')
    const proof = JSON.parse(readFileSync(join(output,'native.json'), 'utf8'))
    const graph = JSON.parse(readFileSync(join(output,'inspection.json'), 'utf8'))
    assert.deepEqual(proof.timerCalls, graph.timerCalls)
    assert.equal(proof.viewportSites.length, 14)
    assert.deepEqual(proof.viewportSites.filter(s => s.guard).map(s => s.key), ['window'])
    assert.ok(proof.viewportSites.every(site => site.adapter === 'viewport'))
    assert.equal(proof.timerCalls.length, 11)
    assert.equal(graph.globals.filter(site => site.adapter === 'timer').length, 10)
    assert.match(readFileSync(join(output,'aot/src/main.js'), 'utf8'), /window\.setTimeout/)
    assert.equal(proof.versions['zone.js'], versions['node_modules/zone.js'].version)
    assert.deepEqual(proof.skippedPolyfills, [])
    assert.ok(proof.dependencies.includes('node_modules/zone.js/fesm2015/zone.js'))
    if (elf) assert.match(proof.elf.sha256, /^[0-9a-f]{64}$/)
    for (const scenario of [['zone','--close'], ['zone','--destroy-module'], ['zone','--fail-window'],
      ['reject'], ['close-error'], ['close-error','--destroy-module'], ['close-error','--destroy-app'],
      ['close-error','--early-listener','--destroy-module'], ['close-error','--early-listener','--destroy-app']]) {
      const run = spawnSync(process.execPath, [memory, ...scenario], {cwd: output, encoding:'utf8', timeout:15000})
      assert.ifError(run.error)
      assert.equal(run.status, 0, scenario.join(' ') + '\n' + run.stderr.slice(-1800))
      console.log(scenario.join(' '),run.stdout)
    }
    if (process.argv.includes('--keep')) console.log('Target ' + basename(output))
  } finally {
    if (!elf && !process.argv.includes('--keep')) rmSync(output, {recursive:true, force:true})
    rmSync(fixture, {recursive:true, force:true})
  }
})
