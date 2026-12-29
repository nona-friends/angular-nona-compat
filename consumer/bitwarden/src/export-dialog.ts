import { NgComponentOutlet } from '@angular/common';
import { Component, DestroyRef, forwardRef, inject, input, output } from '@angular/core';
import { COMPOSITION_BUFFER_MODE } from '@angular/forms';
import { I18nService } from '@bitwarden/common/platform/abstractions/i18n.service';
import { DialogRef } from './dialog-controls.js';
import { ExportDesktopComponent } from './upstream/export/export-desktop.component.js';
import { ExportSession, type ExportRequest } from './export-form.js';

const messages: Pick<I18nService, 't'> = {
  t(id) {
    switch (id) {
      case 'exportNoun': case 'exportVerb': return 'Export';
      case 'cancel': return 'Cancel';
      case 'filePassword': return 'File password';
      case 'confirmFilePassword': return 'Confirm file password';
      case 'passwordProtected': return 'Password protected';
      default: throw Error('Unsupported export message ' + id);
    }
  },
};

// ExportDesktopComponent is a selectorless dialog at the clients pin.
// Angular creates that exact component and supplies a per-screen DialogRef.
@Component({
  standalone: true,
  selector: 'vault-export',
  imports: [NgComponentOutlet],
  providers: [
    { provide: DialogRef, useExisting: forwardRef(() => VaultExport) },
    { provide: ExportSession, useExisting: forwardRef(() => VaultExport) },
    { provide: COMPOSITION_BUFFER_MODE, useValue: false },
    { provide: I18nService, useValue: messages },
  ],
  template: '<ng-container *ngComponentOutlet="dialog" />',
})
export class VaultExport extends ExportSession implements DialogRef {
  readonly dialog = ExportDesktopComponent;
  readonly busy = input.required<boolean>();
  readonly submitted = output<ExportRequest>();
  readonly closed = output<string>();
  private readonly lifetime = inject(DestroyRef);
  private result = '';
  private finished = false;

  submit(password: string, success: () => void) {
    if (this.finished || this.lifetime.destroyed || this.busy()) return;
    const active = () => !this.finished && !this.lifetime.destroyed;
    this.submitted.emit({
      password, active,
      saved: file => {
        if (!active() || !file) return;
        this.result = file;
        success();
      },
    });
  }

  close() {
    if (this.finished || this.lifetime.destroyed || (this.busy() && !this.result)) return;
    this.finished = true;
    this.closed.emit(this.result);
  }
}
