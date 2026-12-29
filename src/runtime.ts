import { ErrorHandler, InjectionToken, RendererFactory2, destroyPlatform, inject, ɵINJECTOR_SCOPE, ɵinternalCreateApplication } from '@angular/core';
import type { EnvironmentProviders, Provider } from '@angular/core';
import type { TreeRenderer } from './tree.js';

type RendererWrapper = (delegate: RendererFactory2, tree: TreeRenderer) => RendererFactory2;
export const wrapRenderer = new InjectionToken<RendererWrapper>('native renderer wrapper');

export function rendererProvider(tree: TreeRenderer, factory?: RendererFactory2): Provider {
  return {provide: RendererFactory2, useFactory: () => {
    const delegate = factory ?? {createRenderer: () => tree};
    const wrap = inject(wrapRenderer, {optional: true});
    return wrap ? wrap(delegate, tree) : delegate;
  }};
}

export async function createNativeApplication(renderer: TreeRenderer, scheduling: EnvironmentProviders[],
  providers: (Provider | EnvironmentProviders)[] = [], factory?: RendererFactory2) {
  const app = await ɵinternalCreateApplication({
    appProviders: [ErrorHandler, { provide: ɵINJECTOR_SCOPE, useValue: 'root' },
      ...scheduling, ...providers, rendererProvider(renderer, factory)],
  });
  return { app, destroy: () => {
    try { if (!app.destroyed) app.destroy(); } finally { destroyPlatform(); }
  } };
}
