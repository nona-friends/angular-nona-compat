import { testInstalledForms } from './consumer/forms/install.mjs'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile, copyFile, symlink, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { runInNewContext } from 'node:vm'
import { createTestGui } from './test-gui.mjs'

const major = process.argv[2] || '18'
const root = process.cwd()
const matrix = resolve(root, 'matrix', major)
await mkdir('out', {recursive:true})
const directory = await mkdtemp(resolve(root, 'out/consumer-'))
const npm = process.env.npm_execpath
if (!npm) throw Error('Run with npm run test:consumer')
function run(command, args, cwd, expected = 0) {
  const result = spawnSync(command, args, {cwd, encoding:'utf8'})
  if (result.error) throw result.error
  assert.equal(result.status, expected, result.stdout + result.stderr)
  return result.stdout + result.stderr
}
const pack = JSON.parse(run(process.execPath, [npm, 'pack', '--json', '--pack-destination', directory], root))
const manifest = JSON.parse(await readFile(resolve(matrix, 'package.json'), 'utf8'))
manifest.dependencies['angular-nona-compat'] = 'file:./' + pack[0].filename
await writeFile(resolve(directory, 'package.json'), JSON.stringify(manifest))
await copyFile(resolve(matrix,'package-lock.json'), resolve(directory,'package-lock.json'))
run(process.execPath, [npm, 'install', '--ignore-scripts', '--no-audit', '--no-fund'], directory)
run(process.execPath, [npm, 'ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'], directory)
const src = resolve(directory, 'src')
const clipboardText = 'Проверка 🧪\nGTK\t42'
await mkdir(src)
await writeFile(resolve(src, 'main.ts'), `
import { Component, inject, signal } from '@angular/core';
import { NATIVE_CLIPBOARD, NButton, NColumn, NInput, NRow, NText, openNative } from 'angular-nona-compat';
declare const process: {getBuiltinModule(name: string): any; env?: Record<string, string>};
@Component({standalone:true,selector:'consumer-app',imports:[NColumn,NRow,NText,NButton,NInput],templateUrl:'./app.html'})
class App {
  private readonly clipboard = inject(NATIVE_CLIPBOARD);
  readonly clipboardTest = process.env?.NONA_CONSUMER_CLIPBOARD_TEST === '1';
  copyFixture() { this.clipboard.writeText(${JSON.stringify(clipboardText)}); }
  count = signal(0);
  concealed = signal(false);
  expanded = signal(false);
  controls = signal(false);
  submissions = signal(0);
  styled = signal(true);
  disabled = signal(false);
  query = signal('');
  edits: string[] = [];
  edit(value: string) { this.edits.push(value); this.query.set(value); }
  rows = Array.from({length: 24}, (_, index) => index + 1);
  returnToTop: () => void = () => {};
  selected = signal('choice-299');
  choices = signal(Array.from({length: 300}, (_, index) => 'choice-' + index));
  add() { this.count.update(value => value + 1); }
  ngOnDestroy() { console.log('closed'); }
}
void openNative(process.getBuiltinModule('nona:gui'), App, 'consumer-app',
  {title: 'Angular native', width: 480, height: 400, scroll: {minWidth: 320}}).then(app => {
  (app.instance as App).returnToTop = () => { app.scrollToStart(); (app.instance as App).add(); };
  (globalThis as any).consumer = app;
  console.log('ready');
});
`)
const cli = ['node_modules/angular-nona-compat/consumer-cli.mjs', major, 'src', 'main.ts', 'bundle.js']
// Exercise a separate nested application through the installed binary.
async function exerciseWorkspace() {
  const project = resolve(directory, 'workspace')
  const desktop = resolve(project, 'apps/desktop')
  const config = resolve(project, 'config')
  const bundle = resolve(directory, 'workspace.js')
  const entry = 'apps/desktop/main.ts'
  const args = (file = entry) => [cli[0], major, 'workspace', file, bundle, '--workspace', '--no-platform-browser']
  const settings = value => writeFile(resolve(project, 'tsconfig.json'), JSON.stringify(value))
  const reject = (pattern, file) => assert.match(run(process.execPath, args(file), directory, 1), pattern)
  await mkdir(desktop, {recursive:true})
  await mkdir(config)
  await mkdir(resolve(project, 'lib'))
  await writeFile(resolve(project, 'lib/label.ts'), "export const label = 'Nested app';")
  await writeFile(resolve(desktop, 'app.html'), '<p>{{ title }}</p>')
  await writeFile(resolve(desktop, 'main.ts'), `
    import { Component } from '@angular/core';
    import { openNative } from 'angular-nona-compat';
    import { label } from '@example/label';
    declare const testGui: Parameters<typeof openNative>[0];
    @Component({standalone: true, selector: 'nested-app', templateUrl: './app.html'})
    class NestedApp { readonly title = label; }
    Object.assign(globalThis, { ready: openNative(testGui, NestedApp, 'nested-app') });
  `)
  await writeFile(resolve(config, 'paths.json'), `{
    // Relative to this file when no baseUrl is set.
    "compilerOptions": {
      "paths": { "@example/*": ["../lib/*.ts"] },
      "plugins": [{ "name": "unavailable-plugin" }],
      "outDir": "../../ignored",
    },
  }`)
  await writeFile(resolve(config, 'defaults.json'), JSON.stringify({
    compilerOptions: {paths: {'@example/*': ['../missing/*']}},
  }))
  await settings({extends: ['./config/defaults.json', './config/paths']})
  run(process.execPath, args(), directory)
  const built = await readFile(bundle, 'utf8')
  const {all, close} = await openProbe(built)
  try {
    assert.equal(all('text')[0].props.text.trim(), 'Nested app')
  } finally { close() }

  reject(/Usage:/, '../main.ts')
  reject(/relative path/, resolve(desktop, 'main.ts'))
  reject(/relative path/, 'C:\\outside\\main.ts')
  reject(/ENOENT/, 'apps/desktop/missing.ts')
  if (process.platform !== 'win32') {
    const link = resolve(desktop, 'link.ts')
    await symlink('main.ts', link)
    reject(/Symlinks are unsupported/, 'apps/desktop/link.ts')
    await unlink(link)
    const parent = resolve(config, 'link.json')
    await symlink('paths.json', parent)
    await settings({extends: './config/link.json'})
    reject(/Symlinks are unsupported/)
    await unlink(parent)
  }
  for (const parent of ['shared-config', '/outside.json', 'C:\\other.json']) {
    await settings({extends: parent})
    reject(/extends requires a relative config file/)
  }
  await settings({extends: './config/base.json'})
  const base = value => writeFile(resolve(config, 'base.json'), JSON.stringify(value))
  await base({extends: '../tsconfig'})
  reject(/Circular workspace extends/)
  await base({extends: '../../outside.json'})
  reject(/extends outside source directory/)
  await base({compilerOptions: {baseUrl: '../../outside'}})
  reject(/baseUrl outside source directory/)
  await base({compilerOptions: {paths: { '@example/*': ['../../outside/*'] }}})
  reject(/mapping .*outside source directory/)
  for (const alias of ['angular-nona-compat', 'angular-nona-compat/forms', 'angular-nona-compat/*', 'angular-*']) {
    await base({compilerOptions: {paths: {[alias]: ['../lib/*']}}})
    reject(/Invalid workspace mapping/)
  }
  await writeFile(resolve(config, 'base.json'), '{"compilerOptions":')
  reject(/base\.json/)
  assert.equal(await readFile(bundle, 'utf8'), built)
  console.log('PASS installed nested AOT, inherited JSONC mappings, config boundaries and reserved aliases', major)
}
await exerciseWorkspace()

const mapping = target => writeFile(resolve(src, 'tsconfig.json'),
  JSON.stringify({ compilerOptions: { paths: { '@example/*': [target] } } }))
await mapping('../other/*')
assert.match(run(process.execPath, [...cli, '--workspace'], directory, 1), /outside source directory/)
await mapping('./lib/*')
if (process.platform !== 'win32') {
  const link = resolve(src, 'external')
  await symlink('../package.json', link)
  assert.match(run(process.execPath, [...cli, '--workspace'], directory, 1), /Symlinks are unsupported/)
  await unlink(link)
}
await mkdir(resolve(src, 'lib'))
await writeFile(resolve(src, 'lib/count.ts'), 'export const initialCount = 0;')
for (const title of ['Первый', 'Второй']) {
  await writeFile(resolve(src,'app.html'), `<n-column>
    @if (!controls()) {
    <n-text>${title} {{ count() }}</n-text>
    <n-button (click)="add()">Добавить</n-button>
    <select aria-label="Выбор" [hidden]="concealed()" [value]="selected()" (change)="selected.set($any($event.target).value)">
      @for (option of choices(); track option) {
        <option [value]="option">{{ option }}</option>
      }
    </select>
    <n-text>Selected {{ selected() }}</n-text>
    <button type="button" (click)="concealed.set(!concealed())">{{ concealed() ? 'Show choices' : 'Hide choices' }}</button>
    <p hidden>Static hidden text</p>
    <button type="button" (click)="expanded.set(!expanded())">{{ expanded() ? 'Hide rows' : 'Show rows' }}</button>
    @if (clipboardTest && count() === 2 && !expanded()) {
      <button type="button" (click)="copyFixture()">Copy test text</button>
      <n-button (click)="controls.set(true)">Test inputs</n-button>
    }
    @if (expanded()) {
      <n-row width="fill" [gap]="8">
        <n-column [width]="count() === 1 ? 172 : 144"><n-text>Records</n-text></n-column>
        <n-column width="fill"><n-text>{{ rows.length }}</n-text></n-column>
      </n-row>
      @for (row of rows; track row) { <p>Record {{ row }}</p> }
      <button type="button" (click)="returnToTop()">Return to top</button>
    }
    } @else {
      <n-column [width]="styled() ? 'fill' : 'auto'" [gap]="6" [padding]="8">
        <n-row [width]="styled() ? 360 : 'fill'" [gap]="4" [padding]="2">
          <n-input autofocus form="query-form" [(value)]="query" placeholder="Поиск" [disabled]="disabled()"
            (keydown.f8)="styled.set(!styled())"></n-input>
          <n-input [value]="query()" (valueChange)="edit($event)" placeholder="Копия" [disabled]="disabled()"></n-input>
        </n-row>
        <form id="query-form" (submit)="submissions.set(submissions() + 1)">
          <n-text>{{ styled() ? 'Styled' : 'Plain' }} · edits {{ edits.length }}</n-text>
          @if (submissions()) { <n-text>Query submitted {{ submissions() }}</n-text> }
        </form>
        <n-text [width]="styled() ? 240 : null" [height]="styled() ? 48 : null"
          [padding]="styled() ? 4 : null" [radius]="styled() ? 6 : null"
          [color]="styled() ? '#123456' : null" [background]="styled() ? '#abcdef' : null"
          [fontSize]="styled() ? 20 : null" [lineHeight]="styled() ? 24 : null"
          [textAlign]="styled() ? 'center' : null">Фильтр {{ query() }}</n-text>
        <n-button (click)="query.set('Программа')">Set query</n-button>
        <n-button [disabled]="disabled()" (click)="styled.set(!styled())">Стиль</n-button>
      </n-column>
    }
  </n-column>`)
  if (title === 'Второй') {
    // A separate parent supplies baseUrl. Its directory differs from both
    // the root project and the file replacing the entire paths option.
    await mkdir(resolve(src, 'config/defaults'), {recursive:true})
    await writeFile(resolve(src, 'config/defaults/base.json'), JSON.stringify({
      compilerOptions: {baseUrl: '../../lib', paths: {'@example/*': ['missing/*']}},
    }))
    await writeFile(resolve(src, 'config/app.json'), JSON.stringify({
      extends: './defaults/base', compilerOptions: {paths: {'@example/*': ['./*']}},
    }))
    await writeFile(resolve(src, 'tsconfig.json'), JSON.stringify({extends: './config/app.json'}))
    const original = await readFile(resolve(src, 'main.ts'), 'utf8')
    await writeFile(resolve(src, 'main.ts'), "import {initialCount} from '@example/count';\n" +
      original.replace('signal(0)', 'signal(initialCount)'))
    run(process.execPath, [...cli, '--workspace', '--no-platform-browser'], directory)
    if (process.argv.includes('--elf')) {
      // Compile the same workspace entry and template the logical witness
      // exercises, including the 300-choice dropdown.
      console.log(run(process.execPath, [...cli.slice(0,4), 'native', '--workspace', '--no-platform-browser', '--elf'], directory))
      await copyFile(resolve(directory,'native'), resolve(root,'out/consumer-native'))
    }
    await writeFile(resolve(src, 'main.ts'), original)
  } else {
    run(process.execPath, cli, directory)
  }
  const {gui, all, close, clipboard, focused} = createTestGui()
  const env = title === 'Второй' ? { NONA_CONSUMER_CLIPBOARD_TEST: '1' } : {}
  const sandbox = {console, process:{getBuiltinModule: () => gui, env}, performance, setTimeout, clearTimeout, queueMicrotask, TextEncoder}
  runInNewContext(await readFile(resolve(directory, 'bundle.js'), 'utf8'), sandbox)
  const deadline = Date.now() + 5000
  while (!sandbox.consumer && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(sandbox.consumer, 'consumer app bootstrapped')
  assert.equal(all('text')[0].props.text.trim(), title + ' 0')
  all('button')[0].events.get('activate')({})
  await sandbox.consumer.applied()
  assert.equal(all('text')[0].props.text.trim(), title + ' 1')
  const selector = all('dropdown')[0]
  assert.equal(selector.props.selectedId, '299')
  selector.events.get('change')({selectedId: selector.props.items[0].id})
  await sandbox.consumer.applied()
  assert.equal(all('text')[1].props.text.trim(), 'Selected choice-299')
  assert.ok(selector.props.items.some(item => item.id === '1'))
  selector.events.get('change')({selectedId: '1'})
  await sandbox.consumer.applied()
  assert.equal(all('text')[1].props.text.trim(), 'Selected choice-1')
  // Selecting a value on a manually opened page ends manual navigation,
  // even when that value lives on the same page. Returning must reveal it.
  selector.events.get('change')({selectedId: selector.props.items.at(-1).id})
  await sandbox.consumer.applied()
  assert.equal(selector.props.selectedId, null)
  assert.equal(sandbox.consumer.instance.selected(), 'choice-1')
  sandbox.consumer.instance.selected.set('choice-270')
  await sandbox.consumer.applied()
  assert.equal(selector.props.selectedId, '270')
  sandbox.consumer.instance.selected.set('choice-1')
  await sandbox.consumer.applied()
  assert.equal(selector.props.selectedId, '1')
  sandbox.consumer.instance.choices.update(rows => [...rows].reverse())
  await sandbox.consumer.applied()
  assert.equal(all('dropdown')[0], selector)
  assert.equal(selector.props.selectedId, '298')
  sandbox.consumer.instance.selected.set('choice-299')
  await sandbox.consumer.applied()
  assert.equal(selector.props.selectedId, '0')
  assert.equal(all('text')[1].props.text.trim(), 'Selected choice-299')
  assert.equal(all('text').length, 2)
  const toggle = all('button')[1]
  const stale = selector.events.get('change')
  toggle.events.get('activate')({})
  await sandbox.consumer.applied()
  assert.equal(all('dropdown').length, 0)
  assert.ok(selector.disposed && selector.events.size === 0)
  sandbox.consumer.instance.selected.set('choice-1')
  await sandbox.consumer.applied()
  assert.equal(all('text')[1].props.text.trim(), 'Selected choice-1')
  toggle.events.get('activate')({})
  await sandbox.consumer.applied()
  stale({selectedId: '0'})
  await sandbox.consumer.applied()
  assert.equal(all('button')[1], toggle)
  assert.equal(all('dropdown')[0].props.selectedId, '298')
  assert.equal(sandbox.consumer.instance.selected(), 'choice-1')
  console.log('PASS installed hidden binding, detached native events and restore', title)
  const surface = all('column')[0]
  assert.equal(surface.props.scroll, true)
  assert.equal(surface.children[0].props.minWidth, 320)
  assert.deepEqual(Array.from(surface.children[0].props.padding), [0, 10, 10, 0])
  all('button')[2].events.get('activate')({})
  await sandbox.consumer.applied()
  assert.equal(all('text').at(-1).props.text, 'Record 24')
  const row = all('row')[0]
  const [fixed, fluid] = row.children
  assert.equal(row.props.width, 'fill')
  assert.equal(fixed.props.width, 172)
  assert.equal(fluid.props.width, 'fill')
  surface.viewport = {scrollX: 0, scrollY: 780, viewportWidth: 480, viewportHeight: 400, maxScrollX: 0, maxScrollY: 1010}
  const back = all('button').find(node => node.props.text === 'Return to top')
  back.events.get('activate')({})
  await sandbox.consumer.applied()
  assert.equal(surface.viewport.scrollY, 0)
  assert.equal(all('text')[0].props.text.trim(), title + ' 2')
  assert.equal(all('button')[1], toggle)
  assert.equal(all('button').at(-1), back)
  assert.equal(row, all('row')[0])
  assert.equal(fixed, row.children[0])
  assert.equal(fixed.props.width, 144)
  assert.equal(fluid, row.children[1])
  assert.equal(fluid.props.width, 'fill')
  console.log('PASS installed fixed and fill columns with retained widgets', title)
  console.log('PASS installed scrollable window, return to start and retained controls', title)
  assert.equal(clipboard.length, 0)
  assert.ok(!all('button').some(button => button.props.text === 'Copy test text'))
  all('button')[2].events.get('activate')({})
  await sandbox.consumer.applied()
  const copy = all('button').find(button => button.props.text === 'Copy test text')
  if (title === 'Второй') {
    assert.ok(copy)
    copy.events.get('activate')({})
    await sandbox.consumer.applied()
    assert.deepEqual(clipboard, [clipboardText])
  } else assert.equal(copy, undefined)
  // The X11 entry reaches this same section after its clipboard check.
  const {instance, applied} = sandbox.consumer
  instance.controls.set(true)
  await applied()
  const [input, mirror] = all('entry')
  const [line] = all('row')
  const column = line.parent
  const caption = all('text').at(-1)
  const style = all('button').at(-1)
  assert.equal(input.props.accessibleName, 'Поиск')
  assert.equal(mirror.props.accessibleName, 'Копия')
  assert.deepEqual(line.children.map(child => child.props.width), ['fill', 'fill'])
  assert.equal(style.props.text, 'Стиль')
  assert.deepEqual([column.kind, column.props.width, column.props.gap, column.props.padding], ['column', 'fill', 6, 8])
  assert.deepEqual([line.kind, line.props.width, line.props.gap, line.props.padding], ['row', 360, 4, 2])
  const appearance = () => {
    const {width, height, padding, radius, color, background, fontSize, lineHeight, textAlign} = caption.props
    return {width, height, padding, radius, color, background, fontSize, lineHeight, textAlign}
  }
  assert.deepEqual(appearance(), {width: 240, height: 48, padding: 4, radius: 6, color: '#123456',
    background: '#abcdef', fontSize: 20, lineHeight: 24, textAlign: 'center'})
  const edit = input.events.get('input')
  const change = mirror.events.get('input')
  const activate = style.events.get('activate')
  assert.ok(focused() === input, 'NInput receives focus when its screen opens')
  mirror.events.get('activate')({})
  input.events.get('activate')({})
  await applied()
  assert.equal(instance.submissions(), 1)
  assert.ok(all('text').some(node => node.props.text === 'Query submitted 1'))
  assert.ok(focused() === input && !input.disposed)
  edit({text: 'Генератор'})
  await applied()
  assert.equal(instance.query(), 'Генератор')
  assert.equal(mirror.props.text, 'Генератор')
  assert.equal(caption.props.text, 'Фильтр Генератор')
  assert.equal(instance.edits.length, 0)
  assert.deepEqual(line.children.map(child => child.props.width), ['fill', 'fill'])
  input.events.get('keydown')({keyval: 0xffc5, modifiers: 0})
  await applied()
  assert.equal(instance.styled(), false)
  assert.equal(focused(), input)
  input.events.get('keydown')({keyval: 0xffc5, modifiers: 0})
  await applied()
  activate({})
  await applied()
  assert.equal(all('entry')[0], input)
  assert.equal(focused(), input)
  assert.equal(all('text').at(-1), caption)
  assert.equal(all('row')[0], line)
  assert.equal(line.parent, column)
  assert.equal(column.props.width, 'auto')
  assert.equal(line.props.width, 'fill')
  assert.deepEqual(appearance(), {width: 'fill', height: 32, padding: 0, radius: 0, color: '#000000',
    background: '#00000000', fontSize: 16, lineHeight: 19.2, textAlign: 'start'})
  change({text: 'Сервер'})
  await applied()
  assert.equal(input.props.text, 'Сервер')
  assert.deepEqual(Array.from(instance.edits), ['Сервер'])
  instance.query.set('Программа')
  await applied()
  assert.equal(input.props.text, 'Программа')
  assert.equal(mirror.props.text, 'Программа')
  assert.deepEqual(Array.from(instance.edits), ['Сервер'])
  instance.disabled.set(true)
  await applied()
  for (const widget of [input, mirror, style]) assert.equal(widget.props.enabled, false)
  edit({text: 'Запрещено'})
  change({text: 'Запрещено'})
  activate({})
  await applied()
  assert.equal(instance.query(), 'Программа')
  assert.equal(instance.styled(), false)
  assert.deepEqual(Array.from(instance.edits), ['Сервер'])
  instance.disabled.set(false)
  await applied()
  for (const widget of [input, mirror, style]) assert.equal(widget.props.enabled, true)
  instance.controls.set(false)
  await applied()
  for (const widget of [input, mirror, style]) assert.ok(widget.disposed && !widget.events.size)
  assert.equal(all('entry').length, 0)
  assert.equal(focused(), null)
  edit({text: 'Опоздание'})
  change({text: 'Опоздание'})
  activate({})
  await applied()
  assert.equal(instance.query(), 'Программа')
  assert.equal(instance.styled(), false)
  assert.deepEqual(Array.from(instance.edits), ['Сервер'])
  console.log('PASS installed typed controls, signal editing, style reset, focus and teardown', title)
  close()
}
await writeFile(resolve(src,'app.html'), '<n-text>{{ count( }}</n-text>')
assert.match(run(process.execPath, cli, directory, 1), /app\.html/)
await writeFile(resolve(src,'app.html'), '<n-input [value]="count()"></n-input>')
const invalidValue = run(process.execPath, cli, directory, 1)
assert.match(invalidValue, /app\.html/)
assert.match(invalidValue, /Type 'number' is not assignable to type 'string/)
console.log('PASS installed strict AOT rejects numeric NInput values', major)

if (major === '21') {
  // Give ngc only the declaration. The bundler must reject the transitive
  // runtime import itself, before attempting to load a browser package.
  const guard = resolve(directory, 'browser-check')
  await mkdir(guard)
  await writeFile(resolve(guard, 'main.ts'), "import './library.js';")
  await writeFile(resolve(guard, 'library.ts'), "import '@angular/platform-browser/animations';")
  await writeFile(resolve(guard, 'browser.d.ts'), "declare module '@angular/platform-browser/animations';")
  const before = await readFile(resolve(directory, 'bundle.js'))
  const rejected = run(process.execPath, [cli[0], major, 'browser-check', 'main.ts', 'bundle.js',
    '--no-platform-browser'], directory, 1)
  assert.match(rejected, /Browser dependency rejected: @angular\/platform-browser\/animations/)
  assert.ok(before.equals(await readFile(resolve(directory, 'bundle.js'))))
  console.log('PASS transitive browser dependency rejected without replacing the previous bundle')
}

// Compile a separate form through the installed CLI, with no browser or network globals.
const probe = resolve(directory, 'submit-probe')
await mkdir(probe)
await writeFile(resolve(probe, 'main.ts'), `
import { Component, inject, signal } from '@angular/core';
import { NATIVE_CLIPBOARD, openNative } from 'angular-nona-compat';
declare const testGui: Parameters<typeof openNative>[0];
@Component({standalone: true, selector: 'submit-probe', templateUrl: './form.html'})
class SubmitProbe {
  readonly clipboard = inject(NATIVE_CLIPBOARD);
  submissions = signal(0);
  clicks = 0;
  event?: Event;
  onForm = false;
  submitted(event: Event, form: EventTarget, value: string) {
    this.event = event;
    this.onForm = event.target === form;
    this.clipboard.writeText(value);
    this.submissions.update(count => count + 1);
  }
}
Object.assign(globalThis, { ready: openNative(testGui, SubmitProbe, 'submit-probe') });
`)
await writeFile(resolve(probe, 'form.html'), `
  <form #form (submit)="submitted($event, form, field.value)" (click)="clicks = clicks + 1">
    <input #field type="text" aria-label="Value" (input)="form.requestSubmit()" />
    <button type="submit" (click)="clicks = clicks + 1">Submit</button>
    <p>Submitted {{ submissions() }}</p>
  </form>`)
run(process.execPath, [cli[0], major, 'submit-probe', 'main.ts', 'submit.js', '--no-platform-browser'], directory)
const submitBundle = await readFile(resolve(directory, 'submit.js'), 'utf8')
if (major === '21') {
  const {prepareCommands} = await import('./ci/prepare-commands.mjs')
  await prepareCommands(submitBundle)
}
async function openProbe(bundle = submitBundle) {
  const port = createTestGui()
  const sandbox = {testGui: port.gui, console, performance, setTimeout, clearTimeout, queueMicrotask, TextEncoder}
  runInNewContext(bundle, sandbox)
  const app = await sandbox.ready
  assert.ok(app, 'AOT form probe bootstrapped')
  return {...port, app}
}
// Independent Angular platforms running the same installed bundle.
const {app, all, close, clipboard} = await openProbe()
const other = await openProbe()
try {
  const field = all('entry')[0]
  assert.equal(app.instance.submissions(), 0)
  assert.equal(clipboard.length, 0)
  for (const expected of [1, 2]) {
    field.events.get('input')({text: String(expected)})
    await app.applied()
    assert.equal(app.instance.submissions(), expected)
    assert.equal(app.instance.event.type, 'submit')
    assert.equal(app.instance.event.submitter, null)
    assert.equal(app.instance.onForm, true)
    assert.equal(app.instance.clicks, 0)
    assert.equal(clipboard.length, expected)
    assert.equal(clipboard.at(-1), String(expected))
    assert.equal(all('text')[0].props.text.trim(), 'Submitted ' + expected)
  }
  assert.equal(other.clipboard.length, 0)
  other.all('entry')[0].events.get('input')({text: 'Другое окно 🔒'})
  await other.app.applied()
  assert.deepEqual(other.clipboard, ['Другое окно 🔒'])
  all('button')[0].events.get('activate')({})
  await app.applied()
  assert.equal(app.instance.clicks, 2) // submit button and bubbling form click
  assert.equal(app.instance.event.submitter.name, 'button')
  assert.equal(app.instance.event.submitter.closest('form'), app.instance.event.target)
  assert.equal(app.instance.submissions(), 3)
  assert.deepEqual(clipboard, ['1', '2', '2'])
  const writer = app.instance.clipboard
  const nativeWindow = field.owner
  nativeWindow.writeClipboardText = undefined
  assert.throws(() => writer.writeText('unsupported'), /Window\.writeClipboardText/)
  assert.equal(clipboard.length, 3)
  delete nativeWindow.writeClipboardText
  writer.writeText('')
  const limit = '🧪'.repeat(524288) // Exactly 1,048,576 UTF-16 code units.
  writer.writeText(limit)
  assert.equal(clipboard.length, 5)
  assert.equal(clipboard[3], '')
  assert.ok(clipboard[4] === limit)
  for (const invalid of [null, undefined, 42, {}, 'x\0y', '\ud800', 'a\udc00', '\ud800x', limit + 'a']) {
    assert.throws(() => writer.writeText(invalid))
    assert.equal(clipboard.length, 5)
  }
  close()
  assert.ok(app.app.destroyed)
  assert.throws(() => writer.writeText('closed'))
  assert.equal(clipboard.length, 5)
  other.app.instance.clipboard.writeText(clipboardText)
  assert.deepEqual(other.clipboard, ['Другое окно 🔒', clipboardText])
} finally {
  if (!app.app.destroyed) close()
  other.close()
}
assert.throws(() => other.app.instance.clipboard.writeText('closed'))
assert.equal(other.clipboard.length, 2)
console.log('PASS installed AOT #form.requestSubmit() without a synthetic click')
console.log('PASS installed clipboard, UTF-16 limits, isolated Angular windows and teardown')

async function exerciseShortcuts() {
  const {app, all, close} = await openProbe()
  const shortcuts = all('entry')[0].owner.shortcuts
  let calls = 0
  const register = () => app.addShortcut(114, 4, () => { calls++ })
  try {
    assert.equal(shortcuts.size, 0)
    let previous
    for (let i = 0; i < 100; i++) {
      const off = register()
      assert.equal(typeof off, 'function')
      // Stale handles must not affect a new registration of the same key.
      if (previous) {
        previous.off()
        previous.callback()
      }
      assert.equal(calls, i)
      assert.equal(shortcuts.size, 1)
      const callback = shortcuts.get('114/4')
      callback()
      assert.equal(calls, i + 1)
      off()
      off()
      assert.equal(shortcuts.size, 0)
      callback()
      assert.equal(calls, i + 1)
      previous = {off, callback}
    }
    const off = register()
    const callback = shortcuts.get('114/4')
    callback()
    assert.equal(calls, 101)
    close()
    assert.equal(shortcuts.size, 0)
    callback()
    off()
    assert.equal(calls, 101)
    assert.throws(register)
    assert.equal(shortcuts.size, 0)
  } finally {
    if (!app.app.destroyed) close()
  }
}
await exerciseShortcuts()
console.log('PASS installed shortcut reuse, stale callbacks and window teardown')

// Keep the original submit/shortcut bundle intact. Compile a standalone
// consumer with independent forms and their actions in a sibling footer.
async function exerciseFooterSubmit() {
  const footer = resolve(directory, 'footer-probe')
  await mkdir(footer)
  await writeFile(resolve(footer, 'main.ts'), `
import { Component, signal } from '@angular/core';
import { openNative } from 'angular-nona-compat';
declare const testGui: Parameters<typeof openNative>[0];
@Component({standalone: true, selector: 'footer-probe', templateUrl: './footer.html'})
class FooterProbe {
  readonly disabled = signal(true);
  readonly owner = signal<string | null>('export-form');
  readonly entryOwner = signal<string | null>(null);
  readonly events: Event[] = [];
  cancel = false;
  beforeSubmit(event: Event) { if (this.cancel) event.preventDefault(); }
}
Object.assign(globalThis, { ready: openNative(testGui, FooterProbe, 'footer-probe') });
`)
  await writeFile(resolve(footer, 'footer.html'), `
  <form id="export-form" (submit)="events.push($event)" (click)="events.push($event)">
    <input type="text" aria-label="Export name" />
  </form>
  <form id="other-form" (submit)="events.push($event)" (click)="events.push($event)">
    <input type="text" aria-label="Other name" [attr.form]="entryOwner()" />
  </form>
  <input type="search" aria-label="External name" [attr.form]="entryOwner()" />
  <footer (click)="events.push($event)">
    <button id="save" type="submit" form="export-form" [disabled]="disabled()"
      (click)="beforeSubmit($event)">Export</button>
    <button id="alternate" type="submit" [attr.form]="owner()">Alternate</button>
  </footer>`)
  run(process.execPath, [cli[0], major, 'footer-probe', 'main.ts', 'footer.js', '--no-platform-browser'], directory)
  const {app, all, close} = await openProbe(await readFile(resolve(directory, 'footer.js'), 'utf8'))
  try {
    const {events, disabled, owner, entryOwner} = app.instance
    const [first, second, outside] = all('entry')
    const [save, alternate] = all('button')
    const expectEvents = (...expected) => {
      const trace = Array.from(events, e => e.type + ':' + e.target.id + (e.submitter ? ':' + e.submitter.id : ''))
      assert.deepEqual(trace, expected)
      if (events.length === 2) assert.equal(events[1].submitter, events[0].target)
      return events.splice(0)
    }
    const activate = async (node, ...expected) => {
      node.events.get('activate')({})
      await app.applied()
      return expectEvents(...expected)
    }
    // Enter must not skip the first submitter just because it is disabled.
    assert.equal(save.props.enabled, false)
    await activate(save)
    await activate(first)
    const [click, submit] = await activate(alternate, 'click:alternate', 'submit:export-form:alternate')
    assert.equal(click.target.closest('form'), null)
    submit.target.requestSubmit(click.target)
    await app.applied()
    expectEvents('submit:export-form:alternate')

    disabled.set(false)
    owner.set('other-form')
    await app.applied()
    assert.equal(save.props.enabled, true)
    assert.equal(all('button')[1], alternate)
    assert.throws(() => submit.target.requestSubmit(click.target), /different form/)
    await activate(first, 'click:save', 'submit:export-form:save')
    await activate(save, 'click:save', 'submit:export-form:save')
    await activate(second, 'click:alternate', 'submit:other-form:alternate')
    await activate(alternate, 'click:alternate', 'submit:other-form:alternate')
    await activate(outside)
    entryOwner.set('export-form')
    await app.applied()
    await activate(second, 'click:save', 'submit:export-form:save')
    await activate(outside, 'click:save', 'submit:export-form:save')
    for (const invalid of ['', 'missing-form']) {
      entryOwner.set(invalid)
      await app.applied()
      await activate(second)
      await activate(outside)
    }
    entryOwner.set(null)
    await app.applied()
    assert.equal(all('entry')[1], second)
    assert.equal(all('entry')[2], outside)
    await activate(second, 'click:alternate', 'submit:other-form:alternate')
    await activate(outside)
    app.instance.cancel = true
    await activate(first, 'click:save')
    await activate(save, 'click:save')
    for (const missing of ['missing-form', null]) {
      owner.set(missing)
      await app.applied()
      await activate(alternate, 'click:alternate')
    }
  } finally {
    close()
  }
}
await exerciseFooterSubmit()
console.log('PASS installed AOT footer form ownership, disabled Enter, submitter and click cancellation', major)
console.log('PASS installed tarball, offline reinstall, external AOT rebuild and validation', directory)
await testInstalledForms({ directory, version: manifest.dependencies['@angular/core'], major, npm, run,
  elf: process.argv.includes('--elf') })
