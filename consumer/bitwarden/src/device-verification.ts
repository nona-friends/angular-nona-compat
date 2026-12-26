import {
  booleanAttribute, Component, CUSTOM_ELEMENTS_SCHEMA, Directive, ElementRef,
  inject, input, output, Renderer2, type SimpleChanges,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  COMPOSITION_BUFFER_MODE, FormControl, FormGroup, FormGroupDirective, ReactiveFormsModule, Validators,
} from '@angular/forms';
import { I18nService } from '@bitwarden/common/platform/abstractions/i18n.service';
import { I18nPipe } from '@bitwarden/ui-common';
import { DefaultNewDeviceVerificationComponentService } from './upstream/new-device-verification/default-new-device-verification-component.service.js';
import { NewDeviceVerificationComponentService } from './upstream/new-device-verification/new-device-verification-component.service.js';

const messages: Pick<I18nService, 't'> = {
  t(id) {
    switch (id) {
      case 'verificationCode': return 'Verification code';
      case 'resendCode': return 'Resend code';
      case 'continueLoggingIn': return 'Continue logging in';
      case 'back': return 'Back';
      case 'or': return 'or';
      default: throw Error('Unsupported device verification message ' + id);
    }
  },
};

@Directive({ standalone: true, selector: 'form[formGroup][bitSubmit]' })
export class NativeSubmit {
  readonly bitSubmit = input.required<() => void>();

  constructor() {
    inject(FormGroupDirective, { self: true }).ngSubmit.pipe(takeUntilDestroyed())
      .subscribe(() => this.bitSubmit()());
  }
}

@Directive({ standalone: true, selector: 'button[bitButton]' })
export class NativeButton {
  readonly block = input(false, { transform: booleanAttribute });
}

@Directive({ standalone: true, selector: 'input[appInputVerbatim]' })
export class NativeVerificationInput {
  private readonly renderer = inject(Renderer2);
  private readonly field = inject(ElementRef).nativeElement;

  constructor() {
    // Override the upstream text input before the first native widget is created.
    this.renderer.setProperty(this.field, 'type', 'password');
    this.renderer.setAttribute(this.field, 'aria-label', inject(I18nService).t('verificationCode'));
  }

  ngOnDestroy() { this.renderer.setProperty(this.field, 'value', ''); }
}

@Component({
  standalone: true,
  selector: 'vault-device',
  imports: [ReactiveFormsModule, I18nPipe, NativeSubmit, NativeButton, NativeVerificationInput],
  providers: [
    { provide: COMPOSITION_BUFFER_MODE, useValue: false },
    { provide: I18nService, useValue: messages },
    { provide: NewDeviceVerificationComponentService, useClass: DefaultNewDeviceVerificationComponentService },
  ],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './upstream/new-device-verification/new-device-verification.component.html',
})
export class NewDeviceVerificationComponent {
  readonly sending = input(false);
  readonly sent = input(false);
  readonly submitted = output<string>();
  readonly cancelled = output<void>();
  readonly resendRequested = output<void>();
  readonly showBackButton = inject(NewDeviceVerificationComponentService).showBackButton();

  // Cover the interval between emitting a request and receiving the parent's sending state.
  private resendPending = false;
  readonly formGroup = new FormGroup({
    code: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, control =>
        typeof control.value === 'string' && /^[0-9]{6}$/.test(control.value.trim()) ? null : { code: true }],
    }),
  }, { validators: () => this.resendPending || this.sending() ? { sending: true } : null });

  get disableRequestOTP() { return this.resendPending || this.sending() || this.sent(); }

  ngOnChanges(changes: SimpleChanges) {
    if (changes['sent'] && this.sent()) this.clear();
    else if (changes['sending']) this.formGroup.updateValueAndValidity({ emitEvent: false });
  }

  ngDoCheck() {
    // The parent may reject a request before a sending=true frame is rendered.
    if (!this.resendPending) return;
    this.resendPending = false;
    this.formGroup.updateValueAndValidity({ emitEvent: false });
  }

  resendOTP() {
    if (this.disableRequestOTP) return;
    this.resendPending = true;
    this.formGroup.updateValueAndValidity({ emitEvent: false });
    this.resendRequested.emit();
  }

  readonly submit = () => {
    if (this.sending() || this.resendPending || !this.formGroup.valid) return;
    const code = this.formGroup.controls.code.value.trim();
    this.clear();
    this.submitted.emit(code);
  };

  goBack() {
    this.clear();
    this.cancelled.emit();
  }

  onPaste(_event: unknown): never {
    throw Error('Native device verification does not support paste events. Use ordinary input and press Enter.');
  }

  private clear() { this.formGroup.reset({ code: '' }, { emitEvent: false }); }
  ngOnDestroy() { this.clear(); }
}
