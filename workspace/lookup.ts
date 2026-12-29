import {TreeNode, type TreeRenderer} from '../src/tree.js';

type DocumentTree = TreeRenderer['document'];
let tree: DocumentTree | undefined;
let closed = false;
type Change = { notify(): void; queued: boolean };
const watching = new Set<Change>();

// Notify after the synchronous batch. The job belongs to the current
// registration, so disconnect followed by start cannot revive an old job.
function childrenChanged() {
  for (const listener of watching) {
    if (listener.queued) continue;
    listener.queued = true;
    queueMicrotask(() => {
      listener.queued = false;
      if (watching.has(listener)) listener.notify();
    });
  }
}

export function attachLookup(doc: DocumentTree) {
  tree = doc;
  if (watching.size) tree.childrenChanged = childrenChanged;
}

export function stopWatching() {
  closed = true;
  watching.clear();
  if (tree) tree.childrenChanged = undefined;
}

export function disposeLookup() {
  stopWatching();
  tree = undefined;
}

export const lookup = {
  isNode(test: string, value: unknown): boolean {
    return value instanceof TreeNode && (test === '#node' ||
      value.kind === 'element' && (test === '#element' || value.name === test));
  },
  querySelector(selector: string): TreeNode | null {
    if (!tree?.query) throw Error('Document query requires a mounted Angular root');
    return tree.query(tree.host, selector, true);
  },
  querySelectorAll(selector: string) {
    if (!tree?.queryAll) throw Error('Document query requires a mounted Angular root');
    return tree.queryAll(tree.host, selector, true);
  },
  // Traverse on demand. A retained but detached view must not win a
  // duplicate ID lookup, and moving an @for row changes traversal order.
  getElementById(value: string): TreeNode | null {
    const id = String(value);
    if (!tree || !id) return null;
    const stack = [tree.host];
    while (stack.length) {
      const node = stack.pop()!;
      if (node.kind !== 'element') continue;
      if (node.id === id) return node;
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
    }
    return null;
  },
  hasFocus() { return tree?.hasFocus() ?? false; },
  noFocusedElement() {
    const current = tree?.activeElement;
    if (!current?.isConnected) return true;
    // Angular's afterNextRender may run before Scene releases a hidden widget.
    // Consult the same visibility rules as the next frame, including parents.
    for (let node: TreeNode | null = current; node; node = node.parent) {
      if (tree?.isHidden?.(node) ?? node.ownHidden) return true;
    }
    return false;
  },
  get activeElement() {
    return this.noFocusedElement() ? tree?.body ?? null : tree!.activeElement;
  },
  watch(callback: () => void) {
    const zone = (globalThis as any).Zone?.current;
    const notify = zone ? () => zone.runGuarded(callback) : callback;
    let current: Change | undefined;
    return {
      start() {
        if (closed) throw Error('Native application closed');
        if (current) return;
        current = {notify, queued:false};
        watching.add(current);
        if (tree) tree.childrenChanged = childrenChanged;
      },
      stop() {
        if (current) watching.delete(current);
        current = undefined;
        if (!watching.size && tree) tree.childrenChanged = undefined;
      },
    };
  },
};
