import { Component, DestroyRef, forwardRef, inject, input, output } from '@angular/core';
import { COMPOSITION_BUFFER_MODE } from '@angular/forms';
import { I18nService } from '@bitwarden/common/platform/abstractions/i18n.service';
import { ChangePasswordDialogComponent } from './upstream/change-password/change-password-dialog.component.js';
import { ChangeSession, type ChangeRequest } from './change-form.js';
import { DialogRef } from './dialog-controls.js';

const messages: Pick<I18nService, 't'> = {
  t(id) {
    switch (id) {
      case 'changeMasterPassword': return 'Change master password';
      case 'currentMasterPass': return 'Current master password';
      case 'newMasterPass': return 'New master password';
      case 'confirmNewMasterPass': return 'Confirm new master password';
      case 'masterPassDoesntMatch': return 'Master password confirmation does not match.';
      case 'yourNewPasswordCannotBeTheSameAsYourCurrentPassword':
        return 'Your new password cannot be the same as your current password.';
      case 'cancel': return 'Cancel';
      default: throw Error('Unsupported change password message ' + id);
    }
  },
};

@Component({
  standalone: true,
  selector: 'vault-change-password',
  imports: [ChangePasswordDialogComponent],
  providers: [
    { provide: DialogRef, useExisting: forwardRef(() => VaultChangePassword) },
    { provide: ChangeSession, useExisting: forwardRef(() => VaultChangePassword) },
    { provide: COMPOSITION_BUFFER_MODE, useValue: false },
    { provide: I18nService, useValue: messages },
  ],
  template: '<app-change-password-dialog />',
})
export class VaultChangePassword extends ChangeSession implements DialogRef {
  readonly busy = input.required<boolean>();
  readonly submitted = output<ChangeRequest>();
  readonly closed = output<boolean>();
  private readonly lifetime = inject(DestroyRef);
  private attempt = 0;
  private saved = false;
  private finished = false;

  submit(current: string, next: string, success: () => void) {
    if (this.finished || this.lifetime.destroyed || this.busy()) return;
    const attempt = ++this.attempt;
    const active = () => attempt === this.attempt && !this.finished && !this.lifetime.destroyed;
    this.submitted.emit({
      current, next, active,
      saved: () => {
        if (!active() || this.saved) return;
        this.saved = true;
        // The original Desktop dialog closes in response to passwordChanged.
        success();
      },
    });
  }

  close() {
    if (this.finished || this.lifetime.destroyed || (this.busy() && !this.saved)) return;
    this.finished = true;
    this.closed.emit(this.saved);
  }
}
