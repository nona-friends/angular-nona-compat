import { ApplicationRef, Component, ENVIRONMENT_INITIALIZER, inject, InjectionToken, NgZone, signal, type Type, type Provider, type EnvironmentProviders } from '@angular/core';
import { NButton, NColumn, NInput, NText } from './controls.js';
export { NButton, NColumn, NInput, NRow, NText, type NativeTextAlign, type NativeWidth } from './controls.js';
import { createNativeApplication } from './runtime.js';
import { configurePlatform, scheduling } from './scheduling.js';
import { TreeNode, TreeRenderer } from './tree.js';
import { Scene, type Gui, type NativeWindow, type ScenePresentation } from './scene.js';
import type { RendererFactory2 } from '@angular/core';

export interface NativePlatform {
  presentation: ScenePresentation;
  factory(renderer: TreeRenderer): RendererFactory2;
  start?: typeof createNativeApplication;
  dispose?(): void;
}

export interface NativeClipboard {
  writeText(text: string): void;
}
export const NATIVE_CLIPBOARD = new InjectionToken<NativeClipboard>('Nona native clipboard');

function validateClipboardText(text: string) {
  if (typeof text !== 'string') throw new TypeError('Native clipboard requires a primitive string');
  // A well-formed string at this limit also fits Nona's 3,145,728-byte UTF-8 packet.
  if (text.length > 1_048_576) throw new RangeError('Native clipboard allows 1048576 UTF-16 code units');
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit === 0) throw new TypeError('Native clipboard text cannot contain NUL');
    if (unit < 0xd800 || unit > 0xdfff) continue;
    const next = text.charCodeAt(i + 1);
    if (unit >= 0xdc00 || !(next >= 0xdc00 && next <= 0xdfff)) {
      throw new TypeError('Native clipboard text cannot contain an unpaired surrogate');
    }
    i++;
  }
}

@Component({
  standalone: true, selector: 'native-demo', imports: [NButton, NColumn, NInput, NText],
  host: {'[hidden]': 'hidden()'},
  template: `
    <n-column [padding]="16" [gap]="12">
      <n-text>Количество: {{ count() }}</n-text>
      <n-button (click)="add()">Добавить</n-button>
      <n-input [(value)]="query" placeholder="Поиск" />
      @for (name of visible(); track name) {
        <n-text>{{name}}</n-text>
      } @empty {
        <n-text>Ничего не найдено</n-text>
      }
      <n-button (click)="reverse()">Порядок</n-button>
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
  reverse() { this.names.update(names => [...names].reverse()); }
  ngOnDestroy() { console.log('closed', this.count()); }
}

export async function openNative(gui: Gui, component: Type<unknown> = NativeDemo,
  hostName = 'native-demo',
  options: {title: string; width: number; height: number; scroll?: {minWidth: number}} =
    {title: 'Angular native', width: 480, height: 400},
  providers: (Provider | EnvironmentProviders)[] | ((renderer: TreeRenderer) => (Provider | EnvironmentProviders)[]) = [],
  platform?: NativePlatform) {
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
  let clipboardWindow: NativeWindow | undefined;
  const clipboard: NativeClipboard = {
    writeText(text) {
      const target = clipboardWindow;
      if (!target) throw Error('Native clipboard requires an open window');
      const write = target.writeClipboardText;
      if (typeof write !== 'function') throw Error('Native clipboard requires Window.writeClipboardText');
      validateClipboardText(text);
      write.call(target, text);
    },
  };
  let started: Awaited<ReturnType<typeof createNativeApplication>> | undefined;
  let scene: Scene;
  let zone: NgZone | null;
  let listening = false;
  function listenForDestroy(app: ApplicationRef) {
    // Angular stops dispatching destroy listeners when a client hook throws.
    // Register before the module's root component can add its own listener.
    app.onDestroy(() => {
      if (closed || !started) return;
      closed = true;
      clipboardWindow = undefined;
      // Component hooks run synchronously after the application listeners.
      queueMicrotask(release);
    });
    listening = true;
  }
  try {
    started = await (platform?.start ?? createNativeApplication)(renderer, scheduling, [
      // Angular resolves every multi-provider factory before running any
      // initializer. A client factory can itself register a destroy listener.
      {provide: ENVIRONMENT_INITIALIZER, multi: true, useFactory: () => {
        listenForDestroy(inject(ApplicationRef));
        return () => {};
      }},
      ...(typeof providers === 'function' ? providers(renderer) : providers),
      {provide: NATIVE_CLIPBOARD, useValue: clipboard},
    ], platform?.factory(renderer));
    zone = platform ? started.app.injector.get(NgZone) : null;
    scene = new Scene(gui, renderer, () => request(), close, windowOptions, scroll?.minWidth, platform?.presentation);
  } catch (error) {
    close();
    throw error;
  }
  const {app} = started;
  function release() {
    try { started?.destroy(); } finally {
      try {
        if (scene) scene.dispose();
        else renderer.dispose();
      } finally {
        platform?.dispose?.();
      }
    }
  }
  function close() {
    if (closed) return;
    closed = true;
    clipboardWindow = undefined;
    release();
  }
  // A custom platform can supply an application without using our providers.
  if (!listening) listenForDestroy(app);
  // A zoned application may keep an interval alive for its entire lifetime.
  // A completed Renderer2 batch can be painted without waiting for that timer.
  const paint = () => {
    pending = null;
    if (!closed) scene.commit();
  };
  request = () => {
    if (closed || !opened || pending) return;
    pending = zone ? zone.runOutsideAngular(() => Promise.resolve().then(paint)) :
      Promise.resolve().then(() => closed ? undefined : app.whenStable()).then(paint);
  };
  try {
    const instance = platform?.start ? app.components[0].instance : app.bootstrap(component, host.name).instance;
    if (!closed && !zone) await app.whenStable();
    if (!closed) scene.open();
    if (!closed) clipboardWindow = scene.window;
    opened = true;
    return {app, instance, renderer, close,
      scrollToStart: () => scene.scrollToStart(),
      addShortcut: (keyval: number, modifiers: number, callback: () => void) =>
        scene.addShortcut(keyval, modifiers, callback),
      frameApplied: async () => { await pending; },
      applied: async () => {
        await app.whenStable();
        await pending;
      }};
  } catch (error) {
    close();
    throw error;
  }
}
