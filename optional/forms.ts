import { Directive, forwardRef, output, signal } from '@angular/core';
import { NG_VALUE_ACCESSOR, type ControlValueAccessor } from '@angular/forms';
import { TEXT_FIELD_BINDING, type TextFieldBinding } from './controls.js';

@Directive({
  selector: 'n-input[formControl],n-input[formControlName],n-input[ngModel]',
  standalone: true,
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => NInputValueAccessor), multi: true },
    { provide: TEXT_FIELD_BINDING, useExisting: forwardRef(() => NInputValueAccessor) },
  ],
})
export class NInputValueAccessor implements ControlValueAccessor, TextFieldBinding {
  readonly text = signal('');
  readonly disabled = signal(false);
  readonly valueChange = output<string>();
  private change: (value: string) => void = () => {};
  private touched: () => void = () => {};

  writeValue(value: unknown) {
    if (value != null && typeof value !== 'string') throw TypeError('NInput expects a string or null');
    this.text.set(value ?? '');
  }
  registerOnChange(fn: (value: string) => void) { this.change = fn; }
  registerOnTouched(fn: () => void) { this.touched = fn; }
  setDisabledState(disabled: boolean) { this.disabled.set(disabled); }

  edit(value: string) {
    if (this.disabled() || this.text() === value) return;
    this.text.set(value);
    this.change(value);
    this.valueChange.emit(value);
  }
  touch() { this.touched(); }
}
