import { Component, CUSTOM_ELEMENTS_SCHEMA, inject, input, output, Renderer2, signal, type SimpleChanges } from '@angular/core';

@Component({
  standalone: true,
  selector: 'vault-receive-send',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './receive-send.html',
})
export class ReceiveSendComponent {
  readonly busy = input.required<boolean>();
  readonly received = input.required<{name: string; text: string; hidden: boolean} | null>();
  readonly error = input.required<string>();
  readonly submitted = output<string>();
  readonly cancelled = output<void>();
  readonly reset = output<void>();
  readonly hasLink = signal(false);
  readonly showText = signal(false);
  private readonly renderer = inject(Renderer2);

  ngOnChanges(changes: SimpleChanges) {
    if (changes['received']) {
      this.hasLink.set(false);
      this.showText.set(this.received()?.hidden === false);
    }
  }

  private clearLink(field: {value: string}) {
    this.hasLink.set(false);
    this.renderer.setProperty(field, 'value', '');
  }

  submit(field: {value: string}) {
    if (this.busy() || this.received() || !field.value) return;
    // Keep only the presence flag in component state. Clear the masked field
    // before handing the unmodified link to the parent.
    const link = field.value;
    this.clearLink(field);
    this.submitted.emit(link);
  }

  cancel(field?: {value: string}) {
    if (this.busy()) return;
    if (field) this.clearLink(field);
    this.showText.set(false);
    this.cancelled.emit();
  }

  openAnother() {
    if (this.busy()) return;
    this.showText.set(false);
    this.reset.emit();
  }
}
