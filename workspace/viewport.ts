import type {TreeRenderer} from '../src/tree.js';
import {attachLookup, disposeLookup} from './lookup.js';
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
let closed = false;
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
    const windowEvent = owner === 'window' && (name === 'resize' || name === 'scroll');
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
export const documentEvents = documentListeners.api;
export const viewport = {
  ...windowListeners.api,
  get innerWidth() { return width; },
  get innerHeight() { return height; },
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
  width = w;
  height = h;
  emitWindowEvent(target, 'resize');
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
  disposeLookup();
  windowListeners.dispose();
  documentListeners.dispose();
  target = undefined;
}
