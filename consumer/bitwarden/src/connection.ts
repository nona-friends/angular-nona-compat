import { NgComponentOutlet } from '@angular/common';
import { Component, forwardRef, inject, input, signal } from '@angular/core';
import { I18nService } from '@bitwarden/common/platform/abstractions/i18n.service';
import { DialogRef } from './dialog-controls.js';
import { DIALOG_DATA, DialogService, type NativeDialogRequest } from './dialog-service.js';
import { DesktopLanguage } from './language.js';
import { VerifyNativeMessagingDialogComponent } from './upstream/messaging/verify-native-messaging-dialog.component.js';

export interface ConnectionPrompt {
  readonly request: NativeDialogRequest<boolean>;
  respond(approved: boolean): void;
}

export function inProcessRequest() {
  // This is the only caller. Do not accept an external application name,
  // grant a standing permission or expose the vault to the test requester.
  return VerifyNativeMessagingDialogComponent.open(new DialogService(), Object.freeze({
    applicationName: 'Nona fixture',
  }));
}

@Component({
  standalone: true,
  selector: 'vault-connection-dialog',
  imports: [NgComponentOutlet],
  providers: [
    { provide: I18nService, useExisting: DesktopLanguage },
    { provide: DialogRef, useExisting: forwardRef(() => ConnectionDialog) },
    { provide: DIALOG_DATA, useFactory: () => inject(ConnectionDialog).prompt().request.data },
  ],
  template: '<ng-container *ngComponentOutlet="prompt().request.component" />',
})
export class ConnectionDialog implements DialogRef {
  readonly prompt = input.required<ConnectionPrompt>();
  readonly busy = signal(false);

  close(result = false) {
    if (this.busy()) return;
    this.busy.set(true);
    this.prompt().respond(result === true);
  }

  ngOnDestroy() { this.close(); }
}
