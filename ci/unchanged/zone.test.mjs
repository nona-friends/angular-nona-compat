import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {basename, join, resolve} from 'node:path'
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
    '@angular/common', '@angular/platform-browser', 'rxjs', 'tslib', 'zone.js'].map(name => ['node_modules/' + name,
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
      'void platformBrowser().bootstrapModule(AppModule, {applicationProviders:[provideZoneChangeDetection(' +
        (process.argv.includes('--coalesce') ? '{eventCoalescing: true}' : '') + ')]})',
      '  .then(ref => { (globalThis as any).testModule = ref; }, error => {',
      '    if (!(globalThis as any).failWindow) throw error;',
      '    (globalThis as any).startupError = error.message;',
      '  });',
    ].join('\n'),
    'src/app.module.ts': [
      'import "zone.js";',
      'import {ApplicationRef, Component, inject, NgModule, NgZone} from "@angular/core";',
      'import {BrowserModule} from "@angular/platform-browser";',
      '@Component({standalone:false, selector:"app-root", templateUrl:"./page.html"})',
      'class Page { count = 0; active = NgZone.isInAngularZone();',
      '  private timer = setInterval(() => { throw Error("Test exceeded time limit") }, 60000);',
      '  constructor(){',
      '    if ((globalThis as any).failClose) inject(ApplicationRef).onDestroy(() => {',
      '      clearInterval(this.timer); throw Error("Close failure");',
      '    });',
      '  }',
      '  stop(){ (globalThis as any).testModule.destroy(); }',
      '  increment(){',
      '    NgZone.assertInAngularZone();',
      '    if ((globalThis as any).Zone.currentTask?.type !== "eventTask") throw Error("Expected eventTask");',
      '    Promise.resolve().then(() => {',
      '      NgZone.assertInAngularZone();',
      '      setTimeout(() => { NgZone.assertInAngularZone(); this.count++ }, 0);',
      '    });',
      '  }',
      '  ngOnDestroy(){',
      '    clearInterval(this.timer);',
      '    const state = globalThis as any;',
      '    state.destroyed = (state.destroyed ?? 0) + 1;',
      '    console.log("PASS zone destroy " + this.count + " " + state.destroyed);',
      '  } }',
      '@NgModule({declarations:[Page], imports:[BrowserModule], bootstrap:[Page]}) export class AppModule {}',
    ].join('\n'),
    'src/page.html': '<button (click)="increment()">Count {{ count }}</button><p>In zone {{ active }}</p>' +
      '<button (click)="stop()">Destroy module</button>',
  }
  try {
    mkdirSync(join(client, 'src'), {recursive:true})
    for (const [path, value] of Object.entries(config)) {
      writeFileSync(join(client, path), typeof value === 'string' ? value : JSON.stringify(value))
    }
    const build = spawnSync(process.execPath, [cli, client, basename(output), ...elf ? ['--elf'] : []],
      {cwd: tools, encoding:'utf8', timeout:elf ? 1000000 : 60000})
    assert.equal(build.status, 0, build.stderr.slice(-1600))
    const proof = JSON.parse(readFileSync(join(output,'native.json'), 'utf8'))
    assert.equal(proof.versions['zone.js'], versions['node_modules/zone.js'].version)
    assert.deepEqual(proof.skippedPolyfills, [])
    assert.ok(proof.dependencies.includes('node_modules/zone.js/fesm2015/zone.js'))
    if (elf) assert.match(proof.elf.sha256, /^[0-9a-f]{64}$/)
    for (const mode of ['--close', '--destroy-module', '--fail-window', '--fail-module', '--fail-app']) {
      const run = spawnSync(process.execPath, [memory, 'zone', mode], {cwd: output, encoding:'utf8', timeout:15000})
      assert.ifError(run.error)
      assert.equal(run.status, 0, mode + '\n' + run.stderr.slice(-1800))
      console.log(mode,run.stdout)
    }
    if (process.argv.includes('--keep')) console.log('Target ' + basename(output))
  } finally {
    if (!elf && !process.argv.includes('--keep')) rmSync(output, {recursive:true, force:true})
    rmSync(fixture, {recursive:true, force:true})
  }
})
