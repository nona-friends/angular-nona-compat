import { ErrorHandler, RendererFactory2, destroyPlatform, ɵINJECTOR_SCOPE, ɵinternalCreateApplication } from '@angular/core';
import type { EnvironmentProviders, Provider } from '@angular/core';
import type { TreeRenderer } from './tree.js';

export async function createNativeApplication(renderer: TreeRenderer, scheduling: EnvironmentProviders[],
  providers: (Provider | EnvironmentProviders)[] = [], factory?: RendererFactory2) {
  const app = await ɵinternalCreateApplication({
    appProviders: [ErrorHandler, { provide: ɵINJECTOR_SCOPE, useValue: 'root' }, ...scheduling, ...providers, { provide: RendererFactory2, useValue: factory ?? {
      createRenderer: () => renderer,
    } }],
  });
  return { app, destroy: () => {
    try { if (!app.destroyed) app.destroy(); } finally { destroyPlatform(); }
  } };
}
