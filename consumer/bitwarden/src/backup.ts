import { Component, CUSTOM_ELEMENTS_SCHEMA, input, output, signal, type SimpleChanges } from '@angular/core';
import { PluralizePipe } from '@bitwarden/angular/pluralize.pipe';
import type { Folder, VaultItem } from './model.js';

@Component({
  selector: 'vault-restore',
  standalone: true,
  imports: [PluralizePipe],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './backup.html',
})
export class RestoreComponent {
  readonly files = input.required<string[]>();
  readonly lastFile = input('');
  readonly busy = input.required<boolean>();
  readonly preview = input.required<{ items: VaultItem[]; folders: Folder[] } | null>();
  readonly requested = output<{ file: string; password: string }>();
  readonly confirmed = output<void>();
  readonly cancelled = output<void>();
  readonly file = signal('');
  readonly password = signal('');

  ngOnChanges(changes: SimpleChanges) {
    if (changes['files'] || changes['lastFile']) {
      if (this.files().includes(this.lastFile())) this.select(this.lastFile());
      else if (!this.files().includes(this.file())) this.select(this.files()[0] ?? '');
    }
    if (changes['preview']) this.password.set('');
  }

  select(file: string) {
    this.password.set('');
    this.file.set(file);
  }

  canRequest() {
    return !this.busy() && !this.preview() && this.files().includes(this.file()) && !!this.password();
  }

  submit() {
    if (!this.canRequest()) return;
    const request = { file: this.file(), password: this.password() };
    this.password.set('');
    this.requested.emit(request);
  }

  cancel() {
    if (this.busy()) return;
    this.password.set('');
    this.cancelled.emit();
  }

  ngOnDestroy() { this.password.set(''); }
}
