import { CommonModule } from '@angular/common';
import { Component, CUSTOM_ELEMENTS_SCHEMA, Directive, inject, Injectable, Input, output, signal } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { NATIVE_CLIPBOARD } from 'angular-nona-compat';
import { ItemModule } from './device-controls.js';
import { GeneratorHistory } from './generator-history.js';
import type { GeneratedCredential } from './upstream/generator/generated-credential.js';

const perPage = 3;
type Prompt = 'clear' | GeneratedCredential | null;

@Injectable()
class HistoryPage {
  readonly session = inject(GeneratorHistory).session();
  private readonly clipboard = inject(NATIVE_CLIPBOARD);
  readonly rows = new BehaviorSubject<readonly GeneratedCredential[]>([]);
  readonly offset = signal(0);
  readonly prompt = signal<Prompt>(null);
  readonly status = signal('');
  private alive = true;

  constructor() { this.show(0); }

  show(offset: number) {
    if (!this.alive || this.prompt() || offset < 0 || (offset && offset >= this.session.list().length)) return;
    this.offset.set(offset);
    this.rows.next(this.session.list().slice(offset, offset + perPage));
    this.status.set('');
  }

  describe(value: string) {
    const index = this.rows.value.findIndex(row => row.credential === value);
    const kind = this.rows.value[index]?.algorithm;
    return (kind === 'subaddress' || kind === 'catchall' ? 'email' : kind ?? 'value') +
      ' ' + (this.offset() + index + 1);
  }

  request(value: string) {
    const row = this.rows.value.find(entry => entry.credential === value);
    if (this.alive && row && this.session.includes(row) && !this.prompt()) {
      this.status.set('');
      this.prompt.set(row);
    }
  }

  confirm() {
    const pending = this.prompt();
    this.prompt.set(null);
    if (!this.alive || !pending) return;
    try {
      if (pending === 'clear') {
        this.session.clear();
        this.show(0);
      } else if (this.session.includes(pending) && this.rows.value.includes(pending)) {
        this.clipboard.writeText(pending.credential);
        this.status.set('Copied to clipboard');
      }
    } catch {
      this.status.set(pending === 'clear' ? 'Could not clear history. Reopen the profile.' : 'Could not copy.');
    }
  }

  ngOnDestroy() {
    this.alive = false;
    this.prompt.set(null);
    this.rows.next([]);
    this.rows.complete();
  }
}

// The upstream list projects its value and copy action into separate slots.
// Keep the generated value out of labels, status messages and diagnostics.
@Component({
  standalone: true,
  selector: 'bit-color-password',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <n-row width="fill" [gap]="8">
      @if (revealed()) {
        <input type="text" [readOnly]="true" [attr.aria-label]="'History ' + page.describe(password)" [value]="password" />
      } @else {
        <input type="password" [readOnly]="true" [attr.aria-label]="'History ' + page.describe(password)" [value]="password" />
      }
      <button type="button" (click)="revealed.set(!revealed())">
        {{ (revealed() ? 'Hide ' : 'Reveal ') + page.describe(password) }}
      </button>
    </n-row>`,
})
class HistoryValue {
  readonly page = inject(HistoryPage);
  readonly revealed = signal(false);
  @Input({required: true}) password = '';
  ngOnDestroy() { this.password = ''; this.revealed.set(false); }
}

@Directive({
  standalone: true,
  selector: 'button[appCopyClick]',
  host: { '(click)': 'request()' },
})
class HistoryCopy {
  private readonly page = inject(HistoryPage);
  @Input({required: true}) appCopyClick = '';
  @Input() valueLabel = '';
  @Input() label = '';
  request() { this.page.request(this.appCopyClick); }
  ngOnDestroy() { this.appCopyClick = ''; }
}

@Component({
  selector: 'bit-credential-generator-history',
  standalone: true,
  imports: [CommonModule, ItemModule, HistoryValue, HistoryCopy],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './upstream/generator/credential-generator-history.component.html',
})
class HistoryRows {
  private readonly page = inject(HistoryPage);
  readonly credentials$ = this.page.rows;
  getGeneratedValueText(row: GeneratedCredential) { return this.page.describe(row.credential); }
  getCopyText(row: GeneratedCredential) { return 'Copy ' + this.getGeneratedValueText(row); }
}

@Component({
  selector: 'vault-generator-history',
  standalone: true,
  imports: [HistoryRows],
  providers: [HistoryPage],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <n-column [gap]="8" (keydown.escape.stop)="back()">
      <h2>Generator history</h2>
      <p>{{ page.session.persistent ? 'Saved inside this encrypted test profile.' : 'Cleared when the session ends.' }}</p>
      @if (page.prompt(); as action) {
        <p>{{ action === 'clear' ? 'Clear all generated values in this vault?' :
          'Other apps can read the clipboard. Locking will not clear it.' }}</p>
        <n-row [gap]="8">
          <button type="button" (click)="back()">Cancel</button>
          <button type="button" (click)="page.confirm()">{{ action === 'clear' ? 'Confirm clear' : 'Copy once' }}</button>
        </n-row>
      } @else {
        <n-row [gap]="8">
          <button type="button" (click)="back()">Back to generator</button>
          <button type="button" [disabled]="!page.session.list().length" (click)="page.prompt.set('clear')">Clear history</button>
          <button type="button" [disabled]="!page.offset()" (click)="page.show(page.offset() - size)">Newer</button>
          <button type="button" [disabled]="page.offset() + size >= page.session.list().length"
            (click)="page.show(page.offset() + size)">Older</button>
        </n-row>
        @if (page.session.list().length) {
          <p>Generated values · {{ page.session.list().length }}</p>
          <bit-credential-generator-history />
        } @else {
          <p>No generated values</p>
        }
        @if (page.status()) { <p>{{ page.status() }}</p> }
      }
    </n-column>`,
})
export class GeneratorHistoryView {
  readonly page = inject(HistoryPage);
  readonly size = perPage;
  readonly closed = output<void>();
  back() {
    if (this.page.prompt()) this.page.prompt.set(null);
    else this.closed.emit();
  }
}
