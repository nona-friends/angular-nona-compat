import { Component, effect, inject, output } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { I18nPipe } from '@bitwarden/ui-common';
import { AsyncActionsModule, DialogRef } from './dialog-controls.js';
import { EncryptedExportType } from './upstream/export/encrypted-export-type.enum.js';
import { printableEntry } from './native-text.js';

export interface ExportRequest {
  password: string;
  active(): boolean;
  saved(file: string): void;
}
export abstract class ExportSession {
  abstract submit(password: string, success: () => void): void;
}

function passwordField() {
  return new FormControl('', { nonNullable: true, validators: [
    Validators.required, control => {
      if (!printableEntry(control.value)) return { nativeText: true };
      const length = Array.from(control.value).length;
      // GTK truncates at 1024 code points. Refuse a full buffer so two long
      // passwords with the same retained prefix cannot confirm each other.
      return length >= 12 && length < 1024 ? null : { length: true };
    },
  ] });
}

// Limit the native tools-export body to the verified personal SDK format.
// The surrounding dialog and its external submitter come from Desktop.
@Component({
  standalone: true,
  selector: 'tools-export',
  imports: [ReactiveFormsModule, AsyncActionsModule, I18nPipe],
  template: `
    <form [formGroup]="exportForm" [bitSubmit]="submit" id="export_form_exportForm">
      <p>Encrypted JSON · {{ 'passwordProtected' | i18n }}</p>
      <p>Use a separate password with 12 to 1023 characters.</p>
      <label for="filePassword">{{ 'filePassword' | i18n }}</label>
      <input type="password" id="filePassword" formControlName="filePassword" />
      <label for="confirmFilePassword">{{ 'confirmFilePassword' | i18n }}</label>
      <input type="password" id="confirmFilePassword" formControlName="confirmFilePassword" />
      @if (exportForm.hasError('mismatch') && exportForm.controls.confirmFilePassword.value) {
        <p>File passwords do not match.</p>
      }
    </form>
  `,
})
export class ExportComponent {
  private readonly session = inject(ExportSession);
  private readonly dialog = inject(DialogRef);
  readonly formDisabled = output<boolean>();
  readonly formLoading = output<boolean>();
  readonly skippedAttachmentCountChange = output<number>();
  readonly onSuccessfulExport = output<string>();
  readonly exportForm = new FormGroup({
    format: new FormControl('encrypted_json', { nonNullable: true }),
    fileEncryptionType: new FormControl<EncryptedExportType>(EncryptedExportType.FileEncrypted, { nonNullable: true }),
    filePassword: passwordField(),
    confirmFilePassword: passwordField(),
  }, { validators: group => {
    const value = group.getRawValue();
    if (value.format !== 'encrypted_json' || value.fileEncryptionType !== EncryptedExportType.FileEncrypted) {
      return { format: true };
    }
    return value.filePassword === value.confirmFilePassword ? null : { mismatch: true };
  } });

  constructor() {
    effect(() => this.formLoading.emit(this.dialog.busy()));
    this.exportForm.statusChanges.pipe(takeUntilDestroyed()).subscribe(() =>
      this.formDisabled.emit(!this.exportForm.valid));
  }

  ngOnInit() { this.formDisabled.emit(!this.exportForm.valid); }

  readonly submit = () => {
    if (this.dialog.busy() || !this.exportForm.valid) return;
    const password = this.exportForm.controls.filePassword.value;
    this.exportForm.reset();
    // The Desktop handler accepts a string and ignores it. Personal exports
    // have no organization ID, so no identifier is passed to the SDK.
    this.session.submit(password, () => this.onSuccessfulExport.emit(''));
  };

  ngOnDestroy() { this.exportForm.reset(undefined, { emitEvent: false }); }
}
