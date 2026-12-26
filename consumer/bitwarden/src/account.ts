import { Component, CUSTOM_ELEMENTS_SCHEMA, input, linkedSignal, output, signal } from '@angular/core';
import { validAlias } from './storage.js';
import { registrationHint } from './auth-help.js';

export interface Credentials { alias: string; password: string; includeHint?: boolean }

@Component({
  standalone: true,
  selector: 'vault-account',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './account.html',
})
export class AccountGate {
  readonly alias = input.required<string>();
  readonly busy = input.required<boolean>();
  readonly exporting = input(false);
  readonly reprompt = input(false);
  readonly server = input<'register' | 'login' | null>(null);
  readonly initialAlias = input('');
  readonly includeHint = signal(false);
  readonly hintRequested = output<string>();
  readonly restarted = output<void>();
  readonly submitted = output<Credentials>();
  readonly cancelled = output<void>();
  readonly name = linkedSignal(() => this.initialAlias());
  readonly password = signal('');
  readonly confirmation = signal('');
  readonly hint = registrationHint;

  hintMatchesPassword() {
    return this.server() === 'register' && this.includeHint() && this.password() === this.hint;
  }

  valid() {
    if (this.busy() || this.hintMatchesPassword()) return false;
    if (this.alias()) return this.password().length > 0;
    if (this.server() === 'login') return validAlias(this.name()) && this.password().length > 0;
    if (this.server() === 'register' && this.name() !== this.initialAlias()) return false;
    return (this.exporting() || validAlias(this.name())) &&
      this.password().length >= 12 && this.password() === this.confirmation();
  }

  submit() {
    if (!this.valid()) return;
    const request = { alias: this.alias() || this.name(), password: this.password(),
      includeHint: this.server() === 'register' && this.includeHint() };
    this.clear();
    this.submitted.emit(request);
  }

  requestHint() {
    if (this.busy() || this.server() !== 'login') return;
    this.clear();
    const name = this.alias() || this.name();
    this.hintRequested.emit(validAlias(name) ? name : '');
  }

  private clear() { this.password.set(''); this.confirmation.set(''); this.includeHint.set(false); }
  ngOnDestroy() { this.clear(); }
}
