import {
  Component, CUSTOM_ELEMENTS_SCHEMA, Directive, inject, input, NgModule, type Signal,
} from '@angular/core';
import { NativeSubmit } from './device-verification.js';

// Scope the reference to a single dialog. The native window uses an exclusive
// screen so shortcuts, cancellation and destruction follow the vault lifecycle.
export abstract class DialogRef {
  abstract readonly busy: Signal<boolean>;
  abstract close(): void;
}

@Component({
  selector: 'bit-dialog',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <n-column [gap]="10">
      <h2>{{ title() }}<ng-content select="[bitDialogTitle]" /></h2>
      <ng-content select="[bitDialogContent]" />
      <n-row [gap]="8"><ng-content select="[bitDialogFooter]" /></n-row>
    </n-column>
  `,
})
export class NativeDialog {
  readonly dialogSize = input<'large'>('large');
  readonly title = input('');
}

@Directive({
  selector: 'button[bitDialogClose]',
  standalone: true,
  host: { '(click)': 'cancel()' },
})
export class CloseDialog {
  private readonly ref = inject(DialogRef);
  cancel() {
    if (!this.ref.busy()) this.ref.close();
  }
}

@Directive({
  selector: 'button[bitButton][bitFormButton]',
  standalone: true,
  host: { '[disabled]': 'disabled() || loading() || ref.busy()' },
})
export class DialogButton {
  readonly ref = inject(DialogRef);
  readonly disabled = input(false);
  readonly loading = input(false);
  readonly buttonType = input.required<'primary' | 'secondary'>();
}

@NgModule({ imports: [NativeDialog, CloseDialog], exports: [NativeDialog, CloseDialog] })
export class DialogModule {}

@NgModule({ imports: [DialogButton], exports: [DialogButton] })
export class ButtonModule {}

@NgModule({ imports: [NativeSubmit], exports: [NativeSubmit] })
export class AsyncActionsModule {}
