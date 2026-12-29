import { NgComponentOutlet } from '@angular/common';
import { Component, computed, inject, input, type Type } from '@angular/core';
import { I18nService } from '@bitwarden/common/platform/abstractions/i18n.service';
import { DesktopLanguage } from './language.js';
import { PasskeyRequest } from './passkey-request.js';
import { Fido2CredentialNotFoundComponent } from './upstream/passkeys/fido2-credential-not-found.component.js';
import { Fido2ExcludedCiphersComponent } from './upstream/passkeys/fido2-excluded-ciphers.component.js';
import { Fido2RpIdNotAllowedComponent } from './upstream/passkeys/fido2-rp-id-not-allowed.component.js';

@Component({
  standalone: true,
  selector: 'vault-passkey-dialog',
  imports: [NgComponentOutlet],
  providers: [
    { provide: I18nService, useExisting: DesktopLanguage },
    { provide: PasskeyRequest, useFactory: () => inject(PasskeyDialog).request() },
  ],
  template: '<ng-container *ngComponentOutlet="view()" />',
})
export class PasskeyDialog {
  readonly request = input.required<PasskeyRequest>();
  readonly view = computed<Type<unknown>>(() => {
    switch (this.request().example) {
      case 'missing': return Fido2CredentialNotFoundComponent;
      case 'duplicate': return Fido2ExcludedCiphersComponent;
      default: return Fido2RpIdNotAllowedComponent;
    }
  });
}
