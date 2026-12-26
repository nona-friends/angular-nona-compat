import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { settingsSection } from './upstream/settings/definitions/setting-definition.js';
import { SETTINGS_STATE_PAGES, SettingsStateService } from './upstream/settings/definitions/settings-state.service.js';
import { searchSettings } from './upstream/settings/search/search-settings.js';
import type { SettingsPage } from './upstream/settings/settings-pages.js';
import type { SettingsSearchEntry } from './settings-search-entry.js';
import { SelectComponent, SettingsSwitchComponent } from './settings-controls.js';
import { SettingsSelectCardComponent } from './upstream/settings/shared/settings-select-card.component.js';
import { I18nService } from '@bitwarden/common/platform/abstractions/i18n.service';

// The timeout card has a custom error. Keep the other English messages
// scoped to the card's required-field path.
const fieldMessages: Pick<I18nService, 't'> = {
  t(id) {
    if (id === 'required') return 'Required';
    if (id === 'inputRequired') return 'A value is required.';
    throw Error('Unsupported field message ' + id);
  },
};

export interface Preferences {
  pageSize: number;
  showUsername: boolean;
  lockMinutes: number;
  confirmTrash: boolean;
}

type Section = 'all' | SettingsSearchEntry['page'];

// Only the Desktop timeout presets represented by this client's minute setting.
const timeoutOptions = [
  { label: '1 minute', value: '1' },
  { label: '5 minutes', value: '5' },
  { label: '15 minutes', value: '15' },
  { label: '30 minutes', value: '30' },
  { label: '1 hour', value: '60' },
  { label: '4 hours', value: '240' },
  { label: 'No inactivity timer', value: '0' },
  { label: 'Custom', value: 'custom' },
] as const;
type TimeoutPreset = typeof timeoutOptions[number]['value'];

const settings: readonly (SettingsSearchEntry & { action: string })[] = [
  {
    id: 'pageSize', page: 'general', labelKey: 'Items per page', action: 'Open page size',
    descriptionKey: 'Display 1 to 6 items in the vault list.',
    keywords: ['page size', 'rows', 'pagination'],
  },
  {
    id: 'showUsername', page: 'general', labelKey: 'Show usernames', action: 'Open usernames',
    keywords: ['display', 'email', 'login', 'vault list'],
  },
  {
    id: 'quickCopy', page: 'general', labelKey: 'Show quick copy actions in vault', action: 'Open quick copy',
    descriptionKey: 'Show separate clipboard buttons for login and card fields until the application closes.',
    keywords: ['clipboard', 'quick copy', 'vault display'],
  },
  {
    id: 'confirmTrash', page: 'general', labelKey: 'Confirm before moving to trash', action: 'Open trash',
    keywords: ['delete', 'remove', 'confirmation'],
  },
  {
    id: 'lockMinutes', page: 'security', labelKey: 'Inactivity timeout (minutes)', action: 'Open timeout',
    descriptionKey: 'Lock a profile or end a sample session after 1 to 1440 minutes. Set 0 to disable.',
    keywords: ['lock', 'timeout', 'sign out', 'security', 'never', 'custom'],
  },
  {
    id: 'pin', page: 'security', labelKey: 'Unlock with PIN', action: 'Open PIN',
    keywords: ['security', 'unlock', 'pin', 'password'],
  },
];

function settingsPages(): SettingsPage[] {
  // Each native page renders one section in the shared SettingsComponent.
  return (['general', 'security'] as const).map(id => ({
    id,
    sections: [settingsSection({
      id,
      headingKey: id === 'general' ? 'General' : 'Security',
      component: SettingsComponent,
      settings: Object.fromEntries(settings.filter(entry => entry.page === id)
        .map(entry => [entry.id, entry] as const)),
    })],
  }));
}

function inRange(value: string, min: number, max: number) {
  return /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
}

@Component({
  standalone: true,
  selector: 'vault-settings',
  imports: [SettingsSelectCardComponent, SelectComponent, SettingsSwitchComponent],
  providers: [
    { provide: I18nService, useValue: fieldMessages },
    { provide: SETTINGS_STATE_PAGES, useFactory: settingsPages },
    SettingsStateService,
  ],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './settings.html',
})
export class SettingsComponent {
  private readonly state = inject(SettingsStateService);
  readonly prefs = input.required<Preferences>();
  readonly local = input(false);
  readonly hasPin = input(false);
  readonly pinAction = output<'setup' | 'remove'>();
  readonly quickCopy = input(false);
  readonly quickDraft = linkedSignal(() => this.quickCopy());
  readonly saved = output<Preferences & { quickCopy: boolean }>();
  readonly cancelled = output<void>();
  readonly section = signal<Section>('all');
  readonly selected = signal<SettingsSearchEntry | null>(null);
  readonly current = computed(() => this.selected()?.page ?? this.section());
  readonly query = signal('');
  readonly searching = computed(() => !this.selected() && !!this.query().trim());
  readonly actions = new Map(settings.map(entry => [entry.id, entry.action] as const));
  readonly pageSize = linkedSignal(() => String(this.prefs().pageSize));
  readonly showUsername = linkedSignal(() => this.prefs().showUsername);
  readonly presets = timeoutOptions;
  readonly preset = linkedSignal<TimeoutPreset>(() => {
    const minutes = String(this.prefs().lockMinutes);
    return timeoutOptions.find(option => option.value === minutes)?.value ?? 'custom';
  });
  readonly customMinutes = linkedSignal(() => String(this.prefs().lockMinutes));
  readonly lockMinutes = computed(() => this.preset() === 'custom' ? this.customMinutes() : this.preset());
  readonly confirmTrash = linkedSignal(() => this.prefs().confirmTrash);
  readonly dirty = computed(() => this.pageSize() !== String(this.prefs().pageSize) ||
    this.showUsername() !== this.prefs().showUsername || this.lockMinutes() !== String(this.prefs().lockMinutes) ||
    this.confirmTrash() !== this.prefs().confirmTrash || this.quickDraft() !== this.quickCopy());

  readonly results = computed(() => {
    const query = this.searching() ? this.query().trim() : '';
    const entries = this.state.entries().filter(entry => this.local() || entry.id !== 'pin');
    // Search all accessible settings, even when opened from a single section.
    return query
      ? searchSettings(entries, query, key => key)
      : entries.filter(entry => this.current() === 'all' || this.current() === entry.page)
        .map(entry => ({ entry, label: entry.labelKey }));
  });

  readonly timeoutError = computed(() => inRange(this.lockMinutes(), 0, 1440) ? '' :
    'Enter a whole number of minutes from 0 to 1440.');
  readonly error = computed(() => {
    if (!inRange(this.pageSize(), 1, 6)) return 'Items per page must be a whole number from 1 to 6.';
    return this.timeoutError();
  });
  readonly cardHasError = computed(() => !!this.timeoutError() &&
    this.results().some(row => row.entry.id === 'lockMinutes'));

  navigate(section: Section) {
    this.section.set(section);
    this.search('');
  }

  search(value: string) {
    this.selected.set(null);
    this.query.set(value);
  }

  editMinutes(value: string) {
    this.customMinutes.set(value);
    this.preset.set('custom');
  }

  save() {
    if (this.error()) return;
    this.saved.emit({
      pageSize: Number(this.pageSize()),
      showUsername: this.showUsername(),
      quickCopy: this.quickDraft(),
      lockMinutes: Number(this.lockMinutes()),
      confirmTrash: this.confirmTrash(),
    });
  }
}
