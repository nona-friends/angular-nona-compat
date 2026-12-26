import { Component, CUSTOM_ELEMENTS_SCHEMA, inject, input, output, Renderer2, signal, viewChild, type ElementRef } from '@angular/core';

@Component({
  standalone: true,
  selector: 'vault-authenticator',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './authenticator.html',
})
export class AuthenticatorComponent {
  readonly alias = input.required<string>();
  readonly submitted = output<string>();
  readonly cancelled = output<void>();
  readonly valid = signal(false);
  private readonly field = viewChild<ElementRef<{ value: string }>>('code');
  private readonly renderer = inject(Renderer2);

  validCode(value: string) {
    return /^[0-9]{3} ?[0-9]{3}$/.test(value);
  }

  private clear() {
    this.valid.set(false);
    const field = this.field()?.nativeElement;
    if (field) this.renderer.setProperty(field, 'value', '');
  }

  submit() {
    const value = this.field()?.nativeElement.value;
    if (!this.valid() || !value || !this.validCode(value)) return;
    this.clear();
    this.submitted.emit(value.replace(' ', ''));
  }

  cancel() {
    this.clear();
    this.cancelled.emit();
  }

  ngOnChanges() { this.clear(); }
  ngOnDestroy() { this.clear(); }
}
