import { ErrorHandler, RendererFactory2, destroyPlatform, ɵINJECTOR_SCOPE, ɵinternalCreateApplication } from '@angular/core';
import type { EnvironmentProviders } from '@angular/core';
import type { TreeRenderer } from './tree.js';

export async function createNativeApplication(renderer: TreeRenderer, scheduling: EnvironmentProviders[]) {
  const app = await ɵinternalCreateApplication({
    appProviders: [ErrorHandler, { provide: ɵINJECTOR_SCOPE, useValue: 'root' }, ...scheduling, { provide: RendererFactory2, useValue: {
      createRenderer: () => renderer,
    } }],
  });
  return { app, destroy: () => {
    try { app.destroy(); } finally { destroyPlatform(); }
  } };
}
