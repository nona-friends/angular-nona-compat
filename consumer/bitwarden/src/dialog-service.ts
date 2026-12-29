import { InjectionToken, type Type } from '@angular/core';

export const DIALOG_DATA = new InjectionToken<unknown>('Native dialog data');

// The pinned dialog requests a centered overlay. The GTK shell gives it the
// entire foreground screen and removes the covered controls until it closes.
export class CenterPositionStrategy {
  readonly foreground = true;
}

export interface NativeDialogRequest<T> {
  readonly component: Type<unknown>;
  readonly data: unknown;
  readonly result: Promise<T>;
  finish(value: T): void;
}

// Create a separate result and immutable launch record for each call to the
// original component's open() method. The vault owns the active request.
export class DialogService {
  open<T>(component: Type<unknown>, options: { data: unknown; positionStrategy: CenterPositionStrategy }): NativeDialogRequest<T> {
    if (!(options.positionStrategy instanceof CenterPositionStrategy)) throw Error('Unsupported dialog placement');
    let finish!: (value: T) => void;
    const result = new Promise<T>(resolve => { finish = resolve; });
    return Object.freeze({ component, data: options.data, result, finish });
  }
}
