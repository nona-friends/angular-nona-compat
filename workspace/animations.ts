// Only linked for the synchronous animations entry point on the pinned Angular row.
import {ANIMATION_MODULE_TYPE, DestroyRef, NgModule, NgZone, inject, type Provider,
  type RendererFactory2, type RendererType2} from '@angular/core';
import {AnimationDriver, ɵAnimationEngine, ɵAnimationRendererFactory,
  ɵWebAnimationsStyleNormalizer} from '@angular/animations/browser';
import type {TreeNode, TreeRenderer} from '../src/tree.js';
import {wrapRenderer} from '../src/runtime.js';
import {controlKind} from '../src/scene.js';
import {BrowserModule} from './bridge.js';
import {OpacityPlayer} from './opacity-player.js';

class NativeStyles extends ɵWebAnimationsStyleNormalizer {
  override normalizePropertyName(name: string, errors: Error[]) {
    if (name !== 'opacity' && name !== 'easing') throw Error('Unsupported animation property: ' + name);
    return super.normalizePropertyName(name, errors);
  }
}

class TransitionPlayer extends OpacityPlayer {
  element!: TreeNode;
  snapshot?: number;
  beforeDestroy() {
    const value = this.element.properties.get('native:animation-opacity');
    if (typeof value === 'number') this.snapshot = value;
  }
}

class NativeDriver implements AnimationDriver {
  private readonly active = new Set<OpacityPlayer>();
  private readonly current = new WeakMap<TreeNode, OpacityPlayer>();

  validateStyleProperty(name: string) { return name === 'opacity'; }
  containsElement(node: TreeNode, other: TreeNode) { return node.contains(other); }
  getParentElement(node: TreeNode) { return node.parentElement; }
  query(node: TreeNode, selector: string, multi: boolean) {
    if (multi) return Array.from(node.querySelectorAll(selector));
    const first = node.querySelector(selector);
    return first ? [first] : [];
  }
  computeStyle(_node: TreeNode, name: string): string {
    throw Error('Native animations require explicit keyframes. Unsupported auto style: ' + name);
  }
  animate(node: TreeNode, frames: Array<Map<string,string|number>>, duration: number,
      delay: number, easing: string, previous: unknown[] = []) {
    // The Angular engine snapshots interrupted players just before destroying them.
    for (const old of previous) {
      if (!delay && old instanceof TransitionPlayer && old.element === node && old.snapshot !== undefined) {
        frames[0].set('opacity', old.snapshot);
      }
    }
    const key = 'native:animation-opacity';
    const player = new TransitionPlayer(frames, duration, delay, easing, value => {
      this.current.set(node, player);
      node.properties.set(key, value);
      node.ownerDocument?.invalidate?.();
    });
    player.element = node;
    this.active.add(player);
    player.onDestroy(() => {
      this.active.delete(player);
      if (this.current.get(node) === player) {
        this.current.delete(node);
        node.properties.delete(key);
        node.ownerDocument?.invalidate?.();
      }
    });
    return player;
  }
  destroy() {
    for (const player of this.active) player.destroy();
  }
}

class NativeAnimationFactory extends ɵAnimationRendererFactory {
  override createRenderer(host: TreeNode, type: RendererType2) {
    const renderer = super.createRenderer(host, type);
    if (!host || !type?.data?.['animation']) return renderer;
    const listen = renderer.listen.bind(renderer);
    renderer.listen = (target, event, handler, options) => {
      if (!event.startsWith('@')) return listen(target, event, handler, options);
      if (typeof target === 'string') throw Error('Unsupported global animation listener: ' + target);
      // Angular queues callbacks. Removing a listener also revokes deliveries
      // which have already left the engine when the view is destroyed.
      let live = true;
      const off = listen(target, event, value => { if (live) return handler(value); }, options);
      return () => { live = false; off(); };
    };
    const set = renderer.setProperty.bind(renderer);
    renderer.setProperty = (node: TreeNode, name, value) => {
      if (name.startsWith('@') && name !== '@.disabled') {
        const parent = node.parentElement;
        if (node.name === 'a' || controlKind(node) !== 'text' ||
            (parent && parent !== node.ownerDocument?.host &&
              (parent.name === 'a' || ['button','text'].includes(controlKind(parent))))) {
          throw Error('Native animation requires an independently rendered text element: ' + node.name);
        }
        node.properties.set('native:animation', true);
      }
      set(node, name, value);
    };
    return renderer;
  }
}

function wrap(delegate: RendererFactory2, tree: TreeRenderer) {
  const driver = new NativeDriver();
  // This engine revision reads only doc.body for its root. Traversal, style
  // resolution and the entire playback path are delegated to NativeDriver.
  const engine = new ɵAnimationEngine(tree.document as unknown as Document, driver, new NativeStyles());
  inject(DestroyRef).onDestroy(() => driver.destroy());
  return new NativeAnimationFactory(delegate, engine, inject(NgZone));
}

export function provideAnimations(): Provider[] {
  return [
    {provide: ANIMATION_MODULE_TYPE, useValue: 'BrowserAnimations'},
    {provide: wrapRenderer, useValue: wrap},
  ];
}

@NgModule({imports: [BrowserModule], exports: [BrowserModule], providers: provideAnimations()})
export class BrowserAnimationsModule {}
