import { Component, Directive, forwardRef, inject, input, signal, viewChild } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { I18nService } from '@bitwarden/common/platform/abstractions/i18n.service';
import { I18nPipe } from '@bitwarden/ui-common';
import { NRow } from 'angular-nona-compat';
import { AsyncActionsModule, ButtonModule, DialogModule, DialogRef } from './dialog-controls.js';
import { DesktopLanguage } from './language.js';
import { SshRequestForm, type ApproveSshRequestParams } from './upstream/ssh/approve-ssh-request.js';

export interface SshPrompt {
  cipherName: string;
  applicationName: string;
  namespace: string;
  isAgentForwarding: boolean;
  respond: (allowed: boolean) => void;
}

@Component({
  standalone: true,
  selector: 'form[bit-dialog]',
  imports: [NRow],
  template: `
    <ng-content select="[bitDialogTitle]" />
    <ng-content select="[bitDialogContent]" />
    <n-row [gap]="8"><ng-content select="[bitDialogFooter]" /></n-row>
  `,
})
export class ApprovalLayout {}

@Component({
  standalone: true,
  selector: 'div[bitDialogTitle]',
  template: '<h2><ng-content /></h2>',
})
export class ApprovalTitle {}

@Component({
  standalone: true,
  selector: 'bit-callout',
  template: '<h3>{{ title() }}</h3><p><ng-content /></p>',
})
export class ForwardingWarning {
  readonly title = input.required<string>();
}

@Directive({
  standalone: true,
  selector: 'button[bitDialogClose]',
  host: { 'autofocus': '' },
})
export class FocusDenyButton {}

// A form submission alone must never approve a request. Renderer2 dispatches
// the button click and its default submit synchronously in the same turn.
@Directive({
  standalone: true,
  selector: 'button[bitFormButton][type="submit"]',
  host: { '(click)': 'activate()' },
})
export class AuthorizeButton {
  private activated = false;

  activate() {
    this.activated = true;
    queueMicrotask(() => { this.activated = false; });
  }

  consume() {
    const result = this.activated;
    this.activated = false;
    return result;
  }
}

@Component({
  standalone: true,
  selector: 'vault-ssh-dialog',
  imports: [ReactiveFormsModule, AsyncActionsModule, ButtonModule, DialogModule, I18nPipe,
    ApprovalLayout, ApprovalTitle, ForwardingWarning, FocusDenyButton, AuthorizeButton],
  providers: [
    { provide: I18nService, useExisting: DesktopLanguage },
    { provide: DialogRef, useExisting: forwardRef(() => SshDialog) },
  ],
  templateUrl: './upstream/ssh/approve-ssh-request.html',
})
export class SshDialog extends SshRequestForm implements DialogRef {
  readonly request = input.required<SshPrompt>();
  readonly busy = signal(false);
  private readonly language = inject(DesktopLanguage);
  private readonly authorize = viewChild.required(AuthorizeButton);
  protected readonly dialogRef = {
    close: (allowed: boolean) => {
      if (allowed && !this.busy() && this.authorize().consume()) this.finish(true);
    },
  };
  protected params!: ApproveSshRequestParams;

  ngOnInit() {
    const { cipherName, applicationName, isAgentForwarding, namespace } = this.request();
    this.params = SshRequestForm.open(cipherName, applicationName.trim() || this.language.t('unknownApplication'),
      isAgentForwarding, namespace);
  }

  private finish(allowed: boolean) {
    if (this.busy()) return;
    this.busy.set(true);
    this.request().respond(allowed);
  }

  close() { this.finish(false); }
  ngOnDestroy() { this.close(); }
}

// Each prompt owns its buttons. A queued activation from a discarded prompt
// cannot be delivered to a replacement that reuses the same screen.
@Component({
  standalone: true,
  selector: 'vault-ssh-approval',
  imports: [SshDialog],
  template: '@for (item of [request()]; track item) { <vault-ssh-dialog [request]="item" /> }',
})
export class SshApprovalComponent {
  readonly request = input.required<SshPrompt>();
}
