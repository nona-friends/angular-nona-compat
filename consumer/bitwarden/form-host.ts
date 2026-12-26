// Separate integration test for two sign-in components and the export dialog. There is no
// client session, credential store, SDK dependency or transport in this entry.
import { Component, signal } from '@angular/core';
import { openNative } from 'angular-nona-compat';
import { AuthLayoutComponent } from './auth-layout.js';
import { AuthenticatorComponent } from './authenticator.js';
import { NewDeviceVerificationComponent } from './device-verification.js';
import { VaultExport } from './export-dialog.js';
import type { ExportRequest } from './export-form.js';

@Component({
  standalone: true,
  selector: 'form-check',
  imports: [AuthLayoutComponent, AuthenticatorComponent, NewDeviceVerificationComponent, VaultExport],
  template: `
    <vault-auth-layout [page]="page">
      @switch (stage()) {
        @case ('device') {
          @if (sent()) { <p>Replacement ready</p> }
          <vault-device [sent]="sent()" (resendRequested)="sent.set(true)" (submitted)="device($event)" />
        }
        @case ('factor') {
          <vault-authenticator alias="test" (submitted)="factor($event)" />
        }
        @case ('export') {
          <p>Input test only. No file will be written.</p>
          <vault-export [busy]="false" (submitted)="submit($event)" (closed)="finish($event)" />
        }
        @case ('retry') { <button type="button" (click)="stage.set('export')">Reopen export</button> }
        @case ('done') { <p>All three forms submitted</p> }
      }
    </vault-auth-layout>
  `,
})
export class FormCheck {
  readonly stage = signal<'device' | 'factor' | 'export' | 'retry' | 'done'>('device');
  readonly page = { title: 'Verify your identity', subtitle: 'Synthetic input check', hostname: '' };
  readonly sent = signal(false);
  device(value: string) {
    if (this.stage() !== 'device' || !this.sent() || value !== '147258') throw Error('Unexpected device submission');
    this.stage.set('factor');
  }
  factor(value: string) {
    if (this.stage() !== 'factor' || value !== '246810') throw Error('Unexpected Authenticator submission');
    this.stage.set('export');
  }
  private saves = 0;
  submit(request: ExportRequest) {
    if (this.stage() !== 'export' || !request.active() || request.password !== 'fixtureOnly783' || ++this.saves !== 1) {
      throw Error('Unexpected export submission');
    }
    request.saved('test-receipt');
  }
  finish(result: string) {
    if (!result && !this.saves) { this.stage.set('retry'); return; }
    if (result !== 'test-receipt' || this.saves !== 1) throw Error('Unexpected export result');
    this.stage.set('done');
  }
  ngOnDestroy() { console.log('closed'); }
}

declare const process: { getBuiltinModule(name: 'nona:gui'): Parameters<typeof openNative>[0] };
const gui = process.getBuiltinModule('nona:gui');
const formReady = openNative(gui, FormCheck, 'form-check', {title: 'Desktop input check', width: 800, height: 700});
Object.assign(globalThis, { formReady });
void formReady.then(() => console.log('ready'));
