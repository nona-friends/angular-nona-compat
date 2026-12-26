import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, input, linkedSignal, output, signal } from '@angular/core';
import { searchSettings } from './search-settings.js';
import type { SettingsSearchEntry } from './settings-search-entry.js';

export interface Preferences {
  pageSize: number;
  showUsername: boolean;
  lockMinutes: number;
  confirmTrash: boolean;
}

const settings: readonly SettingsSearchEntry[] = [
  {
    id: 'pageSize', page: 'general', labelKey: 'Items per page',
    descriptionKey: 'Display 1 to 6 items in the vault list.',
    keywords: ['page size', 'rows', 'pagination'],
  },
  {
    id: 'showUsername', page: 'general', labelKey: 'Show usernames',
    keywords: ['display', 'email', 'login', 'vault list'],
  },
  {
    id: 'lockMinutes', page: 'security', labelKey: 'Inactivity timeout (minutes)',
    descriptionKey: 'Lock a profile or end a sample session after 1 to 1440 minutes. Set 0 to disable.',
    keywords: ['lock', 'timeout', 'sign out', 'security'],
  },
  {
    id: 'pin', page: 'security', labelKey: 'Unlock with PIN',
    keywords: ['security', 'unlock', 'pin', 'password'],
  },
  {
    id: 'confirmTrash', page: 'general', labelKey: 'Confirm before moving to trash',
    keywords: ['delete', 'remove', 'confirmation'],
  },
];

function inRange(value: string, min: number, max: number) {
  return /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
}

@Component({
  standalone: true,
  selector: 'vault-settings',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './settings.html',
})
export class SettingsComponent {
  readonly prefs = input.required<Preferences>();
  readonly local = input(false);
  readonly hasPin = input(false);
  readonly pinAction = output<'setup' | 'remove'>();
  readonly saved = output<Preferences>();
  readonly cancelled = output<void>();
  readonly query = signal('');
  readonly pageSize = linkedSignal(() => String(this.prefs().pageSize));
  readonly showUsername = linkedSignal(() => this.prefs().showUsername);
  readonly lockMinutes = linkedSignal(() => String(this.prefs().lockMinutes));
  readonly confirmTrash = linkedSignal(() => this.prefs().confirmTrash);
  readonly dirty = computed(() => this.pageSize() !== String(this.prefs().pageSize) ||
    this.showUsername() !== this.prefs().showUsername || this.lockMinutes() !== String(this.prefs().lockMinutes) ||
    this.confirmTrash() !== this.prefs().confirmTrash);

  readonly results = computed(() => {
    const query = this.query().trim();
    const entries = settings.filter(entry => this.local() || entry.id !== 'pin');
    // This client provides English labels directly as the translation keys.
    return query
      ? searchSettings(entries, query, key => key)
      : entries.map(entry => ({ entry, label: entry.labelKey }));
  });

  readonly error = computed(() => {
    if (!inRange(this.pageSize(), 1, 6)) return 'Items per page must be a whole number from 1 to 6.';
    if (!inRange(this.lockMinutes(), 0, 1440)) return 'Enter a whole number of minutes from 0 to 1440.';
    return '';
  });

  save() {
    if (this.error()) return;
    this.saved.emit({
      pageSize: Number(this.pageSize()),
      showUsername: this.showUsername(),
      lockMinutes: Number(this.lockMinutes()),
      confirmTrash: this.confirmTrash(),
    });
  }
}
