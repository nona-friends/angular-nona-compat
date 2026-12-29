import type {TreeRenderer} from '../src/tree.js';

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
let target: View | undefined;
let closed = false;
const listeners = new Map<Callback, {invoke: Callback; remove: () => void}>();

function check(name: string, options?: boolean | EventListenerOptions) {
  if (name !== 'resize' || options === true || (typeof options === 'object' && options?.capture)) {
    throw Error('Native window listeners support resize without capture');
  }
}

export const viewport = {
  get innerWidth() { return width; },
  get innerHeight() { return height; },
  addEventListener(name: string, callback: Callback | null, options?: boolean | AddEventListenerOptions) {
    check(name, options);
    if (closed) throw Error('Native application closed');
    if (callback == null || listeners.has(callback)) return;
    if (typeof callback !== 'function') throw TypeError('Native resize listeners require a function');
    const signal = typeof options === 'object' ? options?.signal : undefined;
    const once = typeof options === 'object' && options?.once;
    if (signal && signal.aborted) return;
    const remove = () => {
      if (!listeners.delete(callback)) return;
      target?.removeEventListener('resize', invoke);
      if (signal) signal.removeEventListener('abort', remove);
    };
    const invoke = captureEvent('window.resize', event => {
      if (listeners.get(callback)?.invoke !== invoke) return;
      if (once) remove();
      callback.call(target, event);
    });
    if (signal) signal.addEventListener('abort', remove, {once:true});
    listeners.set(callback, {invoke, remove});
    target?.addEventListener('resize', invoke);
  },
  removeEventListener(name: string, callback: Callback | null, options?: boolean | EventListenerOptions) {
    check(name, options);
    if (callback) listeners.get(callback)?.remove();
  },
};

export function attachViewport(view: View) {
  if (target || closed) throw Error('Expected one native application per bundle');
  target = view;
  // A regular function can unsubscribe via this or event.currentTarget.
  // Direct registrations use the original callback as their public key.
  const remove = view.removeEventListener.bind(view);
  view.removeEventListener = (name, callback, options) => {
    if (name === 'resize' && listeners.has(callback)) {
      viewport.removeEventListener(name, callback, options as EventListenerOptions);
    } else remove(name, callback, options);
  };
  Object.defineProperties(view, {
    innerWidth: {get: () => width},
    innerHeight: {get: () => height},
  });
  for (const {invoke} of listeners.values()) view.addEventListener('resize', invoke);
}

export function resize(w: number, h: number) {
  if (!target || closed || (w === width && h === height)) return;
  width = w;
  height = h;
  // Resize is a non-cancelable event on the window itself.
  const event = {type:'resize', target, currentTarget: target as View | null,
    bubbles:false, cancelable:false, defaultPrevented:false,
    preventDefault() {}, stopPropagation() {}};
  try {
    target.deliver('resize', event);
  } finally {
    event.currentTarget = null;
  }
}

export function disposeViewport() {
  closed = true;
  for (const {remove} of listeners.values()) remove();
  target = undefined;
}
