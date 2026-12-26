import { Component, CUSTOM_ELEMENTS_SCHEMA, input, model, output } from '@angular/core';
import { postPasswordHint, testOrigin } from '@bitwarden/sdk-internal/nona-http.js';
import { PasswordHintRequest } from './upstream/common/password-hint.request.js';
import { validAlias } from './storage.js';

export const registrationHint = 'Synthetic reminder';

// Like the pinned PasswordHintComponent, return to sign-in after a successful
// request. The test service accepts only aliases at one non-routable domain.
export async function requestHint(alias: string, signal: AbortSignal) {
  const origin = testOrigin();
  if (!origin || !validAlias(alias)) throw Error('Invalid test address');
  await postPasswordHint(origin, new PasswordHintRequest(alias + '@example.invalid'), signal);
}

@Component({
  standalone: true,
  selector: 'vault-hint',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <form (submit)="submit()">
      <h2>Request a password hint</h2>
      <p>The test service uses a temporary mailbox in memory. No email is sent.</p>
      <label for="hint-alias">Hint account alias</label>
      <input id="hint-alias" [disabled]="busy() || locked()" [value]="alias()"
        (input)="alias.set($any($event.target).value)" />
      <p>{{ valid() ? alias() : 'alias' }}&#64;example.invalid</p>
      <n-row [gap]="8">
        <button type="submit" [disabled]="busy() || !valid()">Request hint</button>
        <button type="button" [disabled]="busy()" (click)="cancelled.emit()">Cancel</button>
      </n-row>
    </form>`,
})
export class PasswordHintGate {
  readonly alias = model.required<string>();
  readonly locked = input.required<boolean>();
  readonly busy = input.required<boolean>();
  readonly requested = output<string>();
  readonly cancelled = output<void>();
  valid() { return validAlias(this.alias()); }
  submit() { if (!this.busy() && this.valid()) this.requested.emit(this.alias()); }
}

@Component({
  standalone: true,
  selector: 'vault-timeout',
  template: `
    <h2>Authentication session expired</h2>
    <p>Sign in again to open the test vault.</p>
    <button type="button" [disabled]="busy()" (click)="login.emit()">Return to sign in</button>`,
})
export class AuthenticationTimeout {
  readonly busy = input.required<boolean>();
  readonly login = output<void>();
}
