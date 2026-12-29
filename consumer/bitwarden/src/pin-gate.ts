import { Component, CUSTOM_ELEMENTS_SCHEMA, inject, input, output, Renderer2, signal, type SimpleChanges } from '@angular/core';
import { pinLength, validPin } from './pin-policy.js';

@Component({
  standalone: true,
  selector: 'vault-pin',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './pin-gate.html',
})
export class PinGate {
  readonly alias = input.required<string>();
  readonly busy = input.required<boolean>();
  readonly setup = input.required<boolean>();
  readonly remaining = input.required<number>();
  readonly expectedLength = input(0);
  private readonly renderer = inject(Renderer2);
  readonly submitted = output<string>();
  readonly cancelled = output<void>();
  readonly pin = signal('');

  ngOnChanges(changes: SimpleChanges) {
    if (changes['alias'] || changes['setup'] || changes['remaining']) this.pin.set('');
  }

  valid() {
    if (this.busy()) return false;
    const value = this.pin();
    return this.setup() ? validPin(value)
      : this.remaining() > 0 && value.length > 0;
  }

  inputPin(value: string, form: { requestSubmit(): void }) {
    if (this.busy()) return;
    this.pin.set(value);
    if (!this.setup() && value.length && pinLength(value) === this.expectedLength()) form.requestSubmit();
  }

  submit(field: unknown) {
    if (!this.valid()) return;
    const value = this.pin();
    this.pin.set('');
    // An entire paste can be submitted before Angular observes any change
    // from the last rendered empty value. Clear the input in that turn too.
    this.renderer.setProperty(field, 'value', '');
    this.submitted.emit(value);
  }

  cancel() {
    if (this.busy()) return;
    this.pin.set('');
    this.cancelled.emit();
  }

  ngOnDestroy() { this.pin.set(''); }
}
