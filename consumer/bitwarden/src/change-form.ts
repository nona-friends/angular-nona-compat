import { Component, CUSTOM_ELEMENTS_SCHEMA, inject, input, output } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { I18nService } from '@bitwarden/common/platform/abstractions/i18n.service';
import { I18nPipe } from '@bitwarden/ui-common';
import { AsyncActionsModule, DialogRef } from './dialog-controls.js';
import { printableEntry, validReplacement } from './native-text.js';
import { compareInputs, ValidationGoal } from './upstream/change-password/compare-inputs.validator.js';
import { InputPasswordFlow } from './upstream/change-password/input-password-flow.js';

export interface ChangeRequest {
  current: string;
  next: string;
  active(): boolean;
  saved(): void;
}

export abstract class ChangeSession {
  abstract submit(current: string, next: string, success: () => void): void;
}

function passwordField(replacement: boolean) {
  return new FormControl('', { nonNullable: true, validators: [
    Validators.required,
    ...(replacement ? [Validators.minLength(12)] : []),
    control => {
      if (!printableEntry(control.value)) return { nativeText: true };
      // A full GTK buffer might be a truncated prefix. Keep existing profiles
      // readable, but never set a replacement at the native truncation limit.
      return replacement && !validReplacement(control.value) ? { length: true } : null;
    },
  ] });
}

@Component({
  standalone: true,
  selector: 'auth-change-password',
  imports: [ReactiveFormsModule, AsyncActionsModule, I18nPipe],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './change-form.html',
})
export class ChangePasswordComponent {
  readonly inputPasswordFlow = input.required<InputPasswordFlow>();
  readonly passwordChanged = output<void>();
  readonly dialog = inject(DialogRef);
  private readonly session = inject(ChangeSession);
  private readonly i18n = inject(I18nService);
  readonly form = new FormGroup({
    currentPassword: passwordField(false),
    newPassword: passwordField(true),
    newPasswordConfirm: passwordField(true),
  }, { validators: [
    compareInputs(ValidationGoal.InputsShouldMatch, 'newPassword', 'newPasswordConfirm',
      this.i18n.t('masterPassDoesntMatch')),
    compareInputs(ValidationGoal.InputsShouldNotMatch, 'currentPassword', 'newPassword',
      this.i18n.t('yourNewPasswordCannotBeTheSameAsYourCurrentPassword')),
  ] });

  ngOnChanges() {
    if (this.inputPasswordFlow() !== InputPasswordFlow.ChangePassword) {
      throw Error('Only the local test profile change password flow is supported.');
    }
  }

  readonly submit = () => {
    if (this.dialog.busy() || !this.form.valid) return;
    const { currentPassword, newPassword } = this.form.getRawValue();
    this.clear();
    this.session.submit(currentPassword, newPassword, () => this.passwordChanged.emit());
  };

  cancel() {
    if (this.dialog.busy()) return;
    this.clear();
    this.dialog.close();
  }

  private clear() { this.form.reset(undefined, { emitEvent: false }); }
  ngOnDestroy() { this.clear(); }
}
