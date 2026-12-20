import { ErrorHandler, RendererFactory2, destroyPlatform, ɵINJECTOR_SCOPE, ɵinternalCreateApplication } from '@angular/core';
import type { EnvironmentProviders, Provider, RendererType2 } from '@angular/core';
import type { TreeNode, TreeRenderer } from './tree.js';

export async function createNativeApplication(renderer: TreeRenderer, scheduling: EnvironmentProviders[], providers: (Provider | EnvironmentProviders)[] = []) {
  const app = await ɵinternalCreateApplication({
    appProviders: [ErrorHandler, { provide: ɵINJECTOR_SCOPE, useValue: 'root' }, ...scheduling, ...providers, { provide: RendererFactory2, useValue: {
      createRenderer: (host: TreeNode | null, type: RendererType2 | null) => renderer.forComponent(host, type),
    } }],
  });
  return { app, destroy: () => {
    try { app.destroy(); } finally { destroyPlatform(); }
  } };
}
