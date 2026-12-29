import {
  Component, CUSTOM_ELEMENTS_SCHEMA, Directive, ElementRef, inject, input, NgModule, Renderer2, type Signal,
} from '@angular/core';
import { NativeSubmit } from './device-verification.js';

// Scope the reference to a single dialog. The native window uses an exclusive
// screen so shortcuts, cancellation and destruction follow the vault lifecycle.
export abstract class DialogRef {
  abstract readonly busy: Signal<boolean>;
  abstract close(result?: boolean): void;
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

@Component({
  selector: 'bit-simple-dialog',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <n-column [gap]="12">
      <h2><ng-content select="[bitDialogTitle]" /></h2>
      <p><ng-content select="[bitDialogContent]" /></p>
      <n-row [gap]="8"><ng-content select="[bitDialogFooter]" /></n-row>
    </n-column>
  `,
})
export class SimpleDialog {}

@Directive({
  selector: 'button[bitDialogClose]',
  standalone: true,
  host: { '(click)': 'cancel()' },
})
export class CloseDialog {
  private readonly ref = inject(DialogRef);
  private readonly renderer = inject(Renderer2);
  private readonly element = inject(ElementRef);
  readonly bitDialogClose = input<boolean | ''>('');

  ngOnInit() {
    // An explicit false is the safe action for a yes/no choice. An unbound
    // close directive keeps the dialog's existing initial focus policy.
    if (this.bitDialogClose() === false) this.renderer.setAttribute(this.element.nativeElement, 'autofocus', '');
  }
  cancel() {
    if (!this.ref.busy()) this.ref.close(this.bitDialogClose() === true);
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

@NgModule({ imports: [NativeDialog, SimpleDialog, CloseDialog], exports: [NativeDialog, SimpleDialog, CloseDialog] })
export class DialogModule {}

@NgModule({ imports: [DialogButton], exports: [DialogButton] })
export class ButtonModule {}

@NgModule({ imports: [NativeSubmit], exports: [NativeSubmit] })
export class AsyncActionsModule {}
