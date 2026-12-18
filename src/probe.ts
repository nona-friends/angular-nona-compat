import { Component, Directive, VERSION, computed, signal } from '@angular/core';
import { createNativeApplication } from './runtime.js';
import { configurePlatform, scheduling } from './scheduling.js';
import { TreeNode, TreeRenderer } from './tree.js';

let destroyed = 0;

@Directive({selector: 'button[nativeProbe]', standalone: true})
export class NativeProbeButton {}

@Component({imports: [NativeProbeButton], selector: 'native-probe', standalone: true, templateUrl: './probe.html'})
export class Probe {
  readonly count = signal(0);
  readonly doubled = computed(() => this.count() * 2);
  readonly hidden = signal('');
  readonly visible = computed(() => ['a', 'b', 'c'].filter(id => id !== this.hidden()));
  selections = 0;
  select(id: string) {
    this.selections++;
    this.hidden.set(id);
  }
  increment() { this.count.update(value => value + 1); }
  ngOnDestroy() { destroyed++; }
}

function expect(actual: unknown, wanted: unknown) {
  if (actual !== wanted) throw new Error('Expected ' + wanted + ', got ' + actual);
}

async function main() {
  expect(typeof globalThis.document, 'undefined');
  expect(typeof globalThis.window, 'undefined');
  expect(typeof globalThis.Element, 'undefined');
  configurePlatform();
  const host = new TreeNode('element', 'native-probe');
  const renderer = new TreeRenderer(host);
  const { app, destroy } = await createNativeApplication(renderer, scheduling);
  try {
    const instance = app.bootstrap(Probe, host.name).instance;
    await app.whenStable();
    const button = host.children[0];
    expect(button.name, 'button');
    expect(button.children[0].value, '0');
    for (const value of ['2', '4']) {
      expect(renderer.emit(button, 'click'), 1);
      await app.whenStable();
      expect(button.children[0].value, value);
    }
    const rows = () => host.children.filter(node => node.properties.has('id'));
    const ids = () => rows().map(node => node.properties.get('id')).join(',');
    expect(ids(), 'a,b,c');
    const [first, removed, last] = rows();
    renderer.removeChild(new TreeNode('element', 'other'), first);
    expect(first.parent, host);
    expect(renderer.emit(removed, 'click'), 1);
    await app.whenStable();
    expect(ids(), 'a,c');
    expect(rows()[0] === first && rows()[1] === last, true);
    expect(removed.parent, null);
    renderer.removeChild(null, removed);
    expect(renderer.emit(removed, 'click'), 0);
    instance.hidden.set('');
    await app.whenStable();
    expect(ids(), 'a,b,c');
    const restored = rows()[1];
    expect(renderer.emit(restored, 'click'), 1);
    await app.whenStable();
    expect(instance.selections, 2);
    expect(ids(), 'a,c');
    console.log('Angular ' + VERSION.full + ' rendered 0, 2, 4');
    destroy();
    expect(destroyed, 1);
    expect(renderer.emit(button, 'click'), 0);
    expect(renderer.emit(last, 'click'), 0);
    console.log('PASS 2/4 destroyed=1 listeners=0');
  } finally {
    if (!app.destroyed) destroy();
  }
}

void main().catch(error => {
  console.error('PROBE FAILED', error);
  throw error;
});
