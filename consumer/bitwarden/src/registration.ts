import { Component, input, output, signal } from '@angular/core';
import { postRegistrationStart, readServerConfig, testOrigin } from '@bitwarden/sdk-internal/nona-http.js';
import { firstValueFrom, of } from 'rxjs';
import { ConfigApiService } from './upstream/common/platform/services/config/config-api.service.js';
import { DefaultServerSettingsService } from './upstream/common/platform/services/default-server-settings.service.js';
import { ServerSettings } from './upstream/common/platform/models/domain/server-settings.js';
import { RegisterSendVerificationEmailRequest } from './upstream/registration/register-send-verification-email.request.js';
import { validAlias } from './storage.js';

export async function registrationAllowed(signal: AbortSignal) {
  const origin = testOrigin();
  if (!origin || signal.aborted) throw Error('No test service');
  const service = new ConfigApiService({
    async send(method, path, body, authenticated, hasResponse) {
      if (method !== 'GET' || path !== '/config' || body !== null ||
          authenticated !== false || !hasResponse) throw Error('Unexpected config request');
      return readServerConfig(origin, signal);
    },
  });
  const response = await service.get(null);
  if (!response.settings) throw Error('Missing test service settings');
  const settings = new DefaultServerSettingsService({ serverSettings$: of(new ServerSettings(response.settings)) });
  const disabled = await firstValueFrom(settings.isUserRegistrationDisabled$);
  const noMail = await firstValueFrom(settings.isEmailVerificationDisabled$);
  return !signal.aborted && origin === testOrigin() && !disabled && noMail;
}

export interface RegistrationTicket {
  readonly alias: string;
  readonly origin: string;
  readonly token: string;
  readonly expiresAt: number;
}

export async function startRegistration(alias: string, signal: AbortSignal): Promise<RegistrationTicket | null> {
  const origin = testOrigin();
  if (!origin || !validAlias(alias)) throw Error('Expected a synthetic account');
  const request = new RegisterSendVerificationEmailRequest(alias + '@example.invalid', '', false);
  // Desktop sends null for an omitted name. The pinned constructor types it as a string.
  const expiresAt = Date.now() + 300_000;
  const token = await postRegistrationStart(origin, { ...request, name: null }, signal);
  if (signal.aborted || origin !== testOrigin() || Date.now() >= expiresAt) throw Error('Registration expired');
  return token === null ? null : { alias, origin, token, expiresAt };
}

@Component({
  standalone: true,
  selector: 'vault-registration-start',
  templateUrl: './registration.html',
})
export class RegistrationStart {
  readonly busy = input.required<boolean>();
  readonly alias = signal('');
  readonly requested = output<string>();
  readonly login = output<string>();
  readonly cancelled = output<void>();
  valid() { return validAlias(this.alias()); }
  submit() { if (!this.busy() && this.valid()) this.requested.emit(this.alias()); }
}
