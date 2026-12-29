import type {ApplicationConfig, PlatformRef, Type} from '@angular/core';
import {scheduling} from '../src/scheduling.js';

type Providers = ApplicationConfig['providers'];
export const moduleProviders: Providers = [];

// Early Angular releases have no applicationProviders bootstrap option.
// The AOT replacement for BrowserModule owns the root providers while
// Angular constructs the application's own NgModule injector.
export async function startModule<T>(platform: PlatformRef, type: Type<T>, providers: Providers) {
  if (moduleProviders.length) throw Error('Concurrent native module bootstrap is unsupported');
  moduleProviders.push(...providers);
  try {
    // Only the legacy zoneless adapter supplies a scheduling override.
    return await platform.bootstrapModule(type, scheduling.length ? {ngZone: 'noop'} : {});
  } finally {
    moduleProviders.length = 0;
  }
}
