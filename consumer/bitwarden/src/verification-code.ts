import { Component, CUSTOM_ELEMENTS_SCHEMA, input, signal } from '@angular/core';
import { verificationCode } from './sdk.js';

@Component({
  selector: 'vault-code',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    @if (value()) {
      <n-row [gap]="8">
        <input type="text" aria-label="Verification code" [readOnly]="true" [value]="value()" />
        <button type="button" (click)="clear()">Hide code</button>
      </n-row>
    } @else {
      <button type="button" (click)="refresh()">Show code</button>
      @if (failed()) { <span>Unable to generate a code for this key.</span> }
    }
  `,
})
export class VerificationCode {
  readonly seed = input.required<string>();
  readonly value = signal('');
  readonly failed = signal(false);
  private timer?: ReturnType<typeof setTimeout>;

  refresh() {
    this.clear();
    try {
      const now = Date.now();
      const { code, period } = verificationCode(this.seed(), now);
      if (!code || !Number.isInteger(period) || period < 1) throw Error('Invalid SDK result');
      this.value.set(code);
      const interval = period * 1000;
      this.timer = setTimeout(() => this.refresh(), interval - now % interval);
    } catch { this.failed.set(true); }
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.value.set('');
    this.failed.set(false);
  }

  ngOnChanges() { this.clear(); }
  ngOnDestroy() { this.clear(); }
}
