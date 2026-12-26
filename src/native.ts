import { Component, Directive, CUSTOM_ELEMENTS_SCHEMA, signal, type Type, type Provider, type EnvironmentProviders } from '@angular/core';
import { createNativeApplication } from './runtime.js';
import { configurePlatform, scheduling } from './scheduling.js';
import { TreeNode, TreeRenderer } from './tree.js';
import { Scene, type Gui } from './scene.js';

@Directive({selector: '[nativeControl]', standalone: true})
class NativeControl {}

@Component({
  standalone: true, selector: 'native-demo', imports: [NativeControl], schemas: [CUSTOM_ELEMENTS_SCHEMA],
  host: {'[hidden]': 'hidden()'},
  template: `
    <n-column nativeControl [padding]="16" [gap]="12">
      <n-text nativeControl>Количество: {{ count() }}</n-text>
      <n-button nativeControl (click)="add()">Добавить</n-button>
      <n-input nativeControl [value]="query()" placeholder="Поиск"
        (input)="search($any($event.target).value)"></n-input>
      @for (name of visible(); track name) {
        <n-text nativeControl>{{name}}</n-text>
      }
      <n-button nativeControl (click)="reverse()">Порядок</n-button>
    </n-column>
  `
})
export class NativeDemo {
  readonly hidden = signal(false);
  readonly count = signal(0);
  readonly query = signal('');
  readonly names = signal(['Сервер', 'Генератор']);
  readonly increment = (n: number) => n + 1;
  add() { this.count.update(this.increment); console.log('count', this.count()); }
  visible() {
    return this.names().filter(name => name.toLowerCase().includes(this.query().trim().toLowerCase()));
  }
  search(value: string) { this.query.set(value); }
  reverse() { this.names.update(names => [...names].reverse()); }
  ngOnDestroy() { console.log('closed', this.count()); }
}

export async function openNative(gui: Gui, component: Type<unknown> = NativeDemo,
  hostName = 'native-demo',
  options: {title: string; width: number; height: number; scroll?: {minWidth: number}} =
    {title: 'Angular native', width: 480, height: 400},
  providers: (Provider | EnvironmentProviders)[] | ((renderer: TreeRenderer) => (Provider | EnvironmentProviders)[]) = []) {
  const {scroll, ...windowOptions} = options;
  if (scroll !== undefined && (!scroll || !Number.isFinite(scroll.minWidth) ||
      scroll.minWidth < 0 || scroll.minWidth > 1048576)) {
    throw new RangeError('Native scroll.minWidth must be between 0 and 1048576 logical pixels');
  }
  configurePlatform();
  if (!(globalThis as any).NodeFilter) (globalThis as any).NodeFilter = Object.freeze({SHOW_ELEMENT:1,FILTER_ACCEPT:1,FILTER_REJECT:2,FILTER_SKIP:3});
  let pending: Promise<void> | null = null;
  let opened = false;
  let closed = false;
  let request = () => {};
  const host = new TreeNode('element', hostName);
  const renderer = new TreeRenderer(host, () => request());
  const {app, destroy} = await createNativeApplication(renderer, scheduling, typeof providers === 'function' ? providers(renderer) : providers);
  const scene = new Scene(gui, renderer, () => request(), close, windowOptions, scroll?.minWidth);
  function close() {
    if (closed) return;
    closed = true;
    try { destroy(); } finally { scene.dispose(); }
  }
  request = () => {
    if (closed || !opened || pending) return;
    pending = Promise.resolve().then(() => app.whenStable()).then(() => {
      pending = null;
      if (!closed) scene.commit();
    });
  };
  try {
    const instance = app.bootstrap(component, host.name).instance;
    await app.whenStable();
    scene.open();
    opened = true;
    return {app, instance, renderer, close,
      scrollToStart: () => scene.scrollToStart(),
      addShortcut: (keyval: number, modifiers: number, callback: () => void) =>
        scene.addShortcut(keyval, modifiers, callback),
      applied: async () => {
      await app.whenStable();
      await pending;
    }};
  } catch (error) {
    close();
    throw error;
  }
}
