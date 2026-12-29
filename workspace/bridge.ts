import {
  ApplicationModule, ApplicationRef, ErrorHandler, NgModule, RendererFactory2,
  platformCore, ɵINJECTOR_SCOPE, type ApplicationConfig, type NgModuleRef,
  type StaticProvider, type Type, type RendererType2,
} from '@angular/core';
import {CommonModule, PlatformLocation, ViewportScroller} from '@angular/common';
import {openNative, type NativePlatform} from '../src/native.js';
import type {TreeNode, TreeRenderer} from '../src/tree.js';
import {StyleEngine} from './css.js';
import {createPresentation} from './presentation.js';
import {sheets} from './sheets.js';
import {disposeTimers} from './timers.js';

declare const nativeHost: Parameters<typeof openNative>[0] & {
  ready?(opened: Awaited<ReturnType<typeof openNative>>): void;
  setTitle?(title: string): void;
  scrollToY?(y: number): void;
  scrollY?(): number;
};
declare const nativeOptions: {title: string; width: number; height: number};

// Angular Router owns matching, redirects, transitions, events and RouterLink.
// Only the desktop window's history is platform-specific.
class LocalHistory {
  private stack: {url:string,state:unknown}[] = [{url:'/',state:null}];
  private index = 0;
  private changes = new Set<(event:any)=>void>();
  private get location() { return this.stack[this.index]; }
  getBaseHrefFromDOM() { return '/'; }
  getState() { return this.location.state; }
  get pathname() { return this.location.url.split(/[?#]/)[0] || '/'; }
  get hash() { const at=this.location.url.indexOf('#'); return at<0 ? '' : this.location.url.slice(at); }
  get search() { return this.location.url.split('#')[0].match(/\?.*$/)?.[0] || ''; }
  get href() { return 'app://local'+this.pathname+this.search+this.hash; }
  replaceState(state:unknown, _title:string, url:string) { this.stack[this.index]={url,state}; }
  pushState(state:unknown, _title:string, url:string) {
    this.stack.splice(++this.index, this.stack.length,{url,state});
  }
  onPopState(fn:(event:any)=>void) { this.changes.add(fn); return ()=>this.changes.delete(fn); }
  onHashChange(_fn:unknown) { return ()=>{}; }
  historyGo(delta:number) {
    if (this.stack[this.index+delta]) {
      this.index += delta;
      for (const fn of this.changes) fn({type:'popstate',state:this.location.state});
    }
  }
  back() { this.historyGo(-1); }
  forward() { this.historyGo(1); }
}
export class Title {
  private title = nativeOptions.title;
  getTitle() { return this.title; }
  setTitle(value:string) { this.title = value; nativeHost.setTitle?.(value); }
}

class NativeViewport extends ViewportScroller {
  getScrollPosition():[number,number] { return [0,nativeHost.scrollY?.() ?? 0]; }
  scrollToPosition([x,y]:[number,number],options?:ScrollOptions) {
    if (x!==0 || options?.behavior==='smooth' || !nativeHost.scrollToY) {
      throw Error('Unsupported native scroll position or behavior');
    }
    nativeHost.scrollToY(y);
  }
  scrollToAnchor(anchor:string) { throw Error('Unsupported native anchor #'+anchor); }
  setOffset() { throw Error('Native anchor offsets are unsupported'); }
  setHistoryScrollRestoration(mode:'manual'|'auto') {
    // The native window never moves itself on a history transition.
    if (mode!=='manual') throw Error('Native history needs manual scroll restoration');
  }
}


function componentRenderer(css: StyleEngine, renderer: TreeRenderer, host: TreeNode | null, type: RendererType2 | null) {
  if (!host || !type) return renderer;
  if (type.encapsulation === 3) throw Error('Unsupported native Shadow DOM for ' + host.name);
  if (!type.styles.length) return renderer;
  const id = 'native-' + type.id;
  for (const rule of type.styles) css.add(rule.replace(/%COMP%/g, id));
  if (type.encapsulation !== 0) return renderer;
  host.setAttribute('_nghost-' + id, '');
  const scoped = Object.create(renderer) as TreeRenderer;
  scoped.createElement = (name, ns) => {
    const node = renderer.createElement(name, ns);
    node.setAttribute('_ngcontent-' + id, '');
    return node;
  };
  return scoped;
}

@NgModule({exports: [CommonModule, ApplicationModule]})
export class BrowserModule {}

// Native callbacks start outside the registration context. Capture it once,
// exactly when Angular registers each listener, including listeners on globals.
function bindEvents(renderer: TreeRenderer) {
  const zone = (globalThis as any).Zone;
  if (!zone) return;
  const listen = renderer.listen.bind(renderer);
  renderer.listen = (target, name, callback) => {
    const context = zone.current;
    if (context === zone.root || name.split('.').includes('zoneless')) return listen(target, name, callback);
    return listen(target, name, event => {
      // Angular uses the eventTask boundary for event coalescing. The native
      // widget already owns the subscription. The task lasts one dispatch.
      const task = context.scheduleEventTask('Renderer2.' + name, callback, {}, () => {}, () => {});
      try {
        return context.runTask(task, undefined, [event]);
      } finally {
        context.cancelTask(task);
      }
    });
  };
}

async function bootstrap<T>(start: () => Promise<T>): Promise<T> {
  try {
    return await start();
  } catch (error) {
    disposeTimers();
    throw error;
  }
}

async function mount(root: Type<unknown>, config?: ApplicationConfig, start?: NativePlatform['start']) {
  const selector = (root as any).ɵcmp?.selectors?.[0]?.[0];
  if (!selector) throw Error('Expected an AOT component with an element selector');
  const css = new StyleEngine(sheets);
  const opened = await openNative(nativeHost, root, selector, nativeOptions, [
    {provide: PlatformLocation, useValue: new LocalHistory()},
    {provide: ViewportScroller, useValue: new NativeViewport()},
    {provide: Title, useValue: new Title()},
    ...(config?.providers ?? []),
  ], {
    factory: renderer => {
      bindEvents(renderer);
      return {createRenderer: (host, type) => componentRenderer(css, renderer, host, type)};
    },
    presentation: createPresentation(css),
    dispose: disposeTimers,
    start,
  });
  if (opened.app.destroyed) disposeTimers();
  // Angular notifies ApplicationRef listeners before the component hooks.
  // Let synchronous ngOnDestroy callbacks finish before draining the pool.
  else opened.app.onDestroy(() => queueMicrotask(disposeTimers));
  nativeHost.ready?.(opened);
  return opened.app;
}

export function bootstrapApplication(root: Type<unknown>, config?: ApplicationConfig) {
  return bootstrap(() => mount(root, config));
}

// Angular owns initialization, the NgModuleRef and bootstrap of its declared root.
export function platformBrowser(extraProviders: StaticProvider[] = []) {
  return {
    bootstrapModule<T>(moduleType: Type<T>, options: {applicationProviders?: ApplicationConfig['providers']} = {}) {
      return bootstrap(async () => {
        if (Object.keys(options).some(k => k !== 'applicationProviders')) throw Error('Unsupported native bootstrapModule options');
        const components = (moduleType as any).ɵmod?.bootstrap;
        const roots = typeof components === 'function' ? components() : components;
        if (roots?.length !== 1) throw Error('Native bootstrapModule requires one declared AOT bootstrap component');
        let ref: NgModuleRef<T> | undefined;
        await mount(roots[0], undefined, async (_renderer, scheduling, providers = [], factory) => {
          const platform = platformCore(extraProviders);
          try {
            ref = await platform.bootstrapModule(moduleType, {
              applicationProviders: [
                ErrorHandler, {provide: ɵINJECTOR_SCOPE, useValue: 'root'}, ...scheduling, ...providers,
                ...(options.applicationProviders ?? []), {provide: RendererFactory2, useValue: factory},
              ],
            });
            const app = ref.injector.get(ApplicationRef);
            if (app.components.length !== 1) throw Error('Expected one root instance');
            return {app, destroy: () => { if (!platform.destroyed) platform.destroy(); }};
          } catch (error) {
            if (!platform.destroyed) platform.destroy();
            throw error;
          }
        });
        return ref!;
      });
    },
  };
}
