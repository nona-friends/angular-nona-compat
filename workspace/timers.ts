// One native application per bundle. Read host functions at call time so
// Zone.js can install its timer patch after module initialization.
type Callback = (...args: unknown[]) => void;
const pending = new Map<number, {handle: number; repeat: boolean}>();
let closed = false;

function schedule(repeat: boolean, callback: Callback, delay?: number, ...args: unknown[]) {
  if (closed) throw Error('Cannot schedule a timer after native application teardown');
  if (typeof callback !== 'function') throw new TypeError('Native timers require a function');
  const invoke = () => {
    if (!pending.has(id)) return;
    if (!repeat) pending.delete(id);
    callback(...args);
  };
  const handle = repeat ? setInterval(invoke, delay) : setTimeout(invoke, delay);
  // Nona uses numeric IDs. Node's memory-device tests expose a Timeout object.
  const id = Number(handle);
  pending.set(id, {handle, repeat});
  return id;
}

function cancel(id?: number, repeat = false) {
  const key = Number(id);
  const task = pending.get(key);
  if (task) {
    pending.delete(key);
    if (task.repeat) clearInterval(task.handle);
    else clearTimeout(task.handle);
  } else {
    // IDs may also come from a library using the same host timer pool.
    if (repeat) clearInterval(id);
    else clearTimeout(id);
  }
}

export const timers = {
  setTimeout: schedule.bind(null, false),
  setInterval: schedule.bind(null, true),
  clearTimeout: (id?: number) => cancel(id),
  clearInterval: (id?: number) => cancel(id, true),
};

export function disposeTimers() {
  if (closed) return;
  closed = true;
  for (const id of pending.keys()) cancel(id);
}
