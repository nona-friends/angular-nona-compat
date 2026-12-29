// Only the sample vault can open these four in-process denial cases. There
// is no transport, authenticator, credential ID or positive result.
export type PasskeyExample = 'missing' | 'duplicate' | 'vault-login' | 'vault-save';
export type PasskeyOutcome = 'not-found' | 'excluded' | 'not-allowed' | 'cancelled';

export class PasskeyRequest {
  readonly rpId: string;
  readonly rpIdNotAllowedOperation: 'registration' | 'assertion';
  readonly result: Promise<PasskeyOutcome>;
  private resolve!: (outcome: PasskeyOutcome) => void;
  private denied = false;
  private settled = false;

  constructor(readonly example: PasskeyExample, private readonly onClose: (request: PasskeyRequest) => void) {
    this.rpId = example === 'missing' ? 'new.example.invalid' :
      example === 'duplicate' ? 'app.example.invalid' : 'vault.example.invalid';
    this.rpIdNotAllowedOperation = example === 'vault-save' || example === 'duplicate' ? 'registration' : 'assertion';
    this.result = new Promise<PasskeyOutcome>(resolve => { this.resolve = resolve; });
  }

  notifyCredentialNotFoundDismissed() {
    if (this.example === 'missing') this.finish('not-found');
  }

  notifyConfirmCreateCredential(approved: false) {
    if (approved !== false) return;
    if (this.example === 'duplicate') this.denied = true;
    if (this.example === 'vault-login' || this.example === 'vault-save') this.finish('not-allowed');
  }

  confirmChosenCipher(choice: undefined) {
    if (this.example === 'duplicate' && this.denied && choice === undefined) this.finish('excluded');
  }

  cancel() { this.finish('cancelled'); }

  private finish(outcome: PasskeyOutcome) {
    // Closing and ngOnDestroy can both notify the same session.
    if (this.settled) return;
    this.settled = true;
    this.resolve(outcome);
    this.onClose(this);
  }
}
