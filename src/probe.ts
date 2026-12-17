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
    app.bootstrap(Probe, host.name);
    await app.whenStable();
    const button = host.children[0];
    expect(button.name, 'button');
    expect(button.children[0].value, '0');
    for (const value of ['2', '4']) {
      expect(renderer.emit(button, 'click'), 1);
      await app.whenStable();
      expect(button.children[0].value, value);
    }
    console.log('Angular ' + VERSION.full + ' rendered 0, 2, 4');
    destroy();
    expect(destroyed, 1);
    expect(renderer.emit(button, 'click'), 0);
    console.log('PASS 2/4 destroyed=1 listeners=0');
  } finally {
    if (!app.destroyed) destroy();
  }
}

void main().catch(error => {
  console.error('PROBE FAILED', error);
  throw error;
});
