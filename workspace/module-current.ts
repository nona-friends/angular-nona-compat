import type {ApplicationConfig, PlatformRef, Type} from '@angular/core';

type Providers = ApplicationConfig['providers'];
export const moduleProviders: Providers = [];

export function startModule<T>(platform: PlatformRef, type: Type<T>, providers: Providers) {
  return platform.bootstrapModule(type, {applicationProviders: providers});
}
