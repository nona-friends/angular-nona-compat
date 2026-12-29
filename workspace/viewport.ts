import type {TreeRenderer} from '../src/tree.js';
import {attachLookup, disposeLookup} from './lookup.js';
import {parseMediaQuery} from './media-query.mjs';
import {StyleEngine} from './css.js';
import {sheets} from './sheets.js';
export {lookup} from './lookup.js';

declare const nativeOptions: {width: number; height: number};
type View = TreeRenderer['document']['defaultView'];
type Callback = (event: any) => boolean | void;

// The native listener owns the subscription. Angular coalesces events at
// the eventTask boundary, so create one task for each dispatch.
export function captureEvent(name: string, callback: Callback): Callback {
  const zone = (globalThis as any).Zone;
  if (!zone || zone.current === zone.root || name.split('.').includes('zoneless')) return callback;
  const context = zone.current;
  return event => {
    const task = context.scheduleEventTask(name, callback, {}, () => {}, () => {});
    try {
      return context.runTask(task, undefined, [event]);
    } finally {
      context.cancelTask(task);
    }
  };
}

let width = nativeOptions.width;
let height = nativeOptions.height;
let offsetX = 0;
let offsetY = 0;
let target: View | undefined;
let engine: StyleEngine | undefined;
let closed = false;

// Module initializers can measure the global styles before Angular mounts.
// Keep the same cascade when component styles and window changes arrive.
export function nativeStyles() {
  if (closed) throw Error('Native application closed');
  if (!engine) {
    engine = new StyleEngine(sheets);
    engine.setViewport(width,height);
  }
  return engine;
}
type EventTarget = Pick<View,'addEventListener' | 'removeEventListener'>;
type Registration = {invoke: Callback; remove: () => void};
type Handler = {callback: Callback; invoke: Callback; slot: Callback};

// Reuse the renderer's application-scoped targets. Subscriptions may precede
// bootstrap, so capture their registration zone before attaching the tree.
function subscriptions(owner: 'window' | 'document') {
  let destination: EventTarget | undefined;
  const groups = new Map<string, Map<Callback,Registration>>();
  const properties = new Map<string,Handler>();
  function check(name: string, options?: boolean | EventListenerOptions) {
    const windowEvent = owner === 'window' && ['resize','scroll','focus','blur'].includes(name);
    if (!windowEvent && !['mousedown','mouseup','keydown','keyup'].includes(name)) {
      throw Error('Unsupported native ' + owner + ' event ' + name);
    }
    if (options === true || (typeof options === 'object' && options?.capture)) {
      throw Error('Native listeners do not support capture');
    }
  }
  function register(name: string, callback: Callback, handler: Callback, options?: AddEventListenerOptions) {
    const group = groups.get(name) ?? new Map<Callback,Registration>();
    const signal = options?.signal;
    const once = options?.once;
    const passive = options?.passive;
    if (group.has(callback) || signal?.aborted) return;
    const remove = () => {
      if (group.get(callback)?.invoke !== invoke) return;
      group.delete(callback);
      destination?.removeEventListener(name, invoke);
      signal?.removeEventListener('abort', remove);
    };
    const invoke: Callback = event => {
      if (group.get(callback)?.invoke !== invoke) return;
      if (once) remove();
      if (!passive) return handler(event);
      const prevent = event.preventDefault;
      try {
        event.preventDefault = () => {};
        handler(event);
      } finally {
        event.preventDefault = prevent;
      }
    };
    signal?.addEventListener('abort', remove, {once:true});
    groups.set(name,group);
    group.set(callback,{invoke,remove});
    destination?.addEventListener(name,invoke);
  }
  function capture(name:string, callback:Callback) {
    if (typeof callback !== 'function') throw TypeError('Native listeners require a function');
    return captureEvent(owner + '.' + name, event => callback.call(destination,event));
  }
  const api = {
    addEventListener(name:string, callback:Callback | null, options?:boolean | AddEventListenerOptions) {
      check(name, options);
      if (closed) throw Error('Native application closed');
      if (callback != null) register(name,callback,capture(name,callback),typeof options === 'object' ? options : undefined);
    },
    removeEventListener(name:string, callback:Callback | null, options?:boolean | EventListenerOptions) {
      check(name, options);
      if (callback) groups.get(name)?.get(callback)?.remove();
    },
  };
  return {
    api,
    attach(view:EventTarget) {
      destination = view;
      const remove = view.removeEventListener.bind(view);
      view.removeEventListener = (name, callback, options) => {
        if (groups.get(name)?.has(callback)) {
          api.removeEventListener(name,callback,options as EventListenerOptions);
        } else remove(name,callback,options);
      };
      for (const [name,group] of groups) {
        for (const {invoke} of group.values()) view.addEventListener(name,invoke);
      }
    },
    get(name:string) { return properties.get(name)?.callback ?? null; },
    set(name:string, callback:Callback | null) {
      const current = properties.get(name);
      if (callback == null) {
        if (current) api.removeEventListener(name,current.slot);
        properties.delete(name);
        return;
      }
      if (closed) throw Error('Native application closed');
      const invoke = capture(name,callback);
      if (current) {
        // Replacing a handler preserves its order relative to subscriptions.
        current.callback = callback;
        current.invoke = invoke;
      } else {
        const slot: Callback = event => {
          if (properties.get(name)?.invoke(event) === false) event.preventDefault();
        };
        properties.set(name,{callback,invoke,slot});
        register(name,slot,slot);
      }
    },
    dispose() {
      for (const group of groups.values()) {
        for (const {remove} of group.values()) remove();
      }
      properties.clear();
      groups.clear();
      destination = undefined;
    },
  };
}
const windowListeners = subscriptions('window');
const documentListeners = subscriptions('document');

// A one-shot matches read must never keep a query or a component alive.
// Observe only lists with subscribers, and notify only at boundary crossings.
const observed = new Set<MediaList>();
class MediaList {
  private readonly listeners = new Map<Callback,Registration>();
  private readonly test: (w:number,h:number) => boolean;
  private handler: {callback:Callback, invoke:Callback} | null = null;
  private readonly slot: Callback = event => this.handler?.invoke(event);
  constructor(readonly media:string) {
    const test = parseMediaQuery(media);
    if (!test) throw Error('Unsupported native media query: ' + media);
    this.test = test;
  }
  get matches() { return this.test(width,height); }
  get onchange() { return this.handler?.callback ?? null; }
  set onchange(fn:Callback | null) {
    if (fn == null) {
      this.removeEventListener('change',this.slot);
      this.handler = null;
      return;
    }
    if (typeof fn !== 'function') throw TypeError('Expected a change handler');
    if (!this.handler) this.addEventListener('change',this.slot);
    this.handler = {callback:fn, invoke:captureEvent('matchMedia.onchange', event => fn.call(this,event))};
  }
  addListener(fn:Callback) { this.addEventListener('change',fn); }
  removeListener(fn:Callback) { this.removeEventListener('change',fn); }
  private validate(type:string, options?:boolean | EventListenerOptions) {
    if (type !== 'change') throw Error('Unsupported media query event: ' + type);
    if (options === true || (typeof options === 'object' && options?.capture)) {
      throw Error('Media query capture is unsupported');
    }
  }
  addEventListener(type:string, fn:Callback | null, options?:boolean | AddEventListenerOptions) {
    this.validate(type,options);
    if (closed) throw Error('Native application closed');
    if (fn == null || this.listeners.has(fn)) return;
    if (typeof fn !== 'function') throw TypeError('Expected a media query listener');
    const opts = typeof options === 'object' ? options : undefined;
    const signal = opts?.signal;
    if (signal?.aborted) return;
    const once = opts?.once;
    // A property handler can be replaced in another Zone. Its registration
    // slot keeps the same order but invokes the most recent captured handler.
    const invoke = fn === this.slot ? fn : captureEvent('matchMedia.change', event => {
      if (once) remove();
      return fn.call(this,event);
    });
    const remove = () => {
      if (this.listeners.get(fn)?.invoke !== invoke) return;
      this.listeners.delete(fn);
      signal?.removeEventListener('abort',remove);
      if (!this.listeners.size) observed.delete(this);
    };
    signal?.addEventListener('abort',remove,{once:true});
    this.listeners.set(fn,{invoke,remove});
    observed.add(this);
  }
  removeEventListener(type:string, fn:Callback | null, options?:boolean | EventListenerOptions) {
    this.validate(type,options);
    if (fn) this.listeners.get(fn)?.remove();
  }
  notify() {
    let stopped = false;
    const event = {type:'change', matches:this.matches, media:this.media, target:this,
      currentTarget:this as MediaList | null, cancelable:false, bubbles:false, defaultPrevented:false,
      preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() { stopped = true; }};
    try {
      for (const [fn,registration] of [...this.listeners]) {
        if (closed || stopped) break;
        if (this.listeners.get(fn) === registration) registration.invoke(event);
      }
    } finally { event.currentTarget = null; }
  }
  dispose() {
    for (const registration of this.listeners.values()) registration.remove();
    this.handler = null;
  }
}

export const documentEvents = documentListeners.api;
declare const nativeDropPolicy: {enable():void; attach():void; refresh():void; dispose():void};
export const dropPolicy = typeof nativeDropPolicy === 'undefined' ? undefined : nativeDropPolicy;
export const viewport = {
  ...windowListeners.api,
  rejectExternalDrops() {
    if (!dropPolicy) throw Error('Missing GTK drop policy binding');
    dropPolicy.enable();
  },
  matchMedia(query:string) {
    if (closed) throw Error('Native application closed');
    return new MediaList(query);
  },
  get innerWidth() { return width; },
  get innerHeight() { return height; },
  get bodyClasses() { return nativeStyles().bodyClasses; },
  get rootClasses() { return nativeStyles().rootClasses; },
  get rootFontSize() {
    return nativeStyles().rootFontPixels() + 'px';
  },
  get onmousedown() { return windowListeners.get('mousedown'); },
  set onmousedown(fn:Callback | null) { windowListeners.set('mousedown',fn); },
  get onmouseup() { return windowListeners.get('mouseup'); },
  set onmouseup(fn:Callback | null) { windowListeners.set('mouseup',fn); },
  get onscroll() { return windowListeners.get('scroll'); },
  set onscroll(fn:Callback | null) { windowListeners.set('scroll',fn); },
};

export function attachViewport(doc: TreeRenderer['document']) {
  if (target || closed) throw Error('Expected one native application per bundle');
  const view = doc.defaultView;
  target = view;
  nativeStyles().attachHost(doc.body);
  nativeStyles().onPageChange = () => doc.invalidate?.();
  attachLookup(doc);
  documentListeners.attach(doc);
  windowListeners.attach(view);
  Object.defineProperties(view, {
    innerWidth: {get: () => width},
    innerHeight: {get: () => height},
    onmousedown: {get: () => viewport.onmousedown, set: (callback:Callback | null) => { viewport.onmousedown = callback; }},
    onmouseup: {get: () => viewport.onmouseup, set: (callback:Callback | null) => { viewport.onmouseup = callback; }},
    onscroll: {get: () => viewport.onscroll, set: (callback:Callback | null) => { viewport.onscroll = callback; }},
  });
}

export function resize(w: number, h: number) {
  if (!target || closed || (w === width && h === height)) return;
  const previous = [...observed].map(list => [list,list.matches] as const);
  width = w;
  height = h;
  emitWindowEvent(target, 'resize');
  for (const [list,matched] of previous) {
    if (observed.has(list) && list.matches !== matched) list.notify();
  }
}

export function scrollPosition(): [number,number] {
  return [offsetX, offsetY];
}

export function scroll(x: number, y: number) {
  if (!target || closed || (x === offsetX && y === offsetY)) return;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  offsetX = x;
  offsetY = y;
  emitWindowEvent(target, 'scroll');
}

function emitWindowEvent(view: View, type: 'resize' | 'scroll') {
  const event = {type, target:view, currentTarget: view as View | null,
    bubbles:false, cancelable:false, defaultPrevented:false,
    preventDefault() {}, stopPropagation() {}};
  try {
    view.deliver(type, event);
  } finally {
    event.currentTarget = null;
  }
}

export function disposeViewport() {
  closed = true;
  if (engine) engine.onPageChange = undefined;
  engine?.attachHost();
  engine = undefined;
  for (const list of observed) list.dispose();
  disposeLookup();
  windowListeners.dispose();
  documentListeners.dispose();
  target = undefined;
}
