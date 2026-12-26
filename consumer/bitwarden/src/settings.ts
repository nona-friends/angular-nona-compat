import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { SETTINGS_STATE_PAGES, SettingsStateService } from './upstream/settings/definitions/settings-state.service.js';
import { searchSettings } from './upstream/settings/search/search-settings.js';
import { SETTINGS_PAGES } from './upstream/settings/settings-pages.js';
import { SettingsNavComponent, type Section } from './settings-nav.js';
import { NativeSettingsSection } from './settings-section.js';
import type { SettingsSearchEntry } from './settings-search-entry.js';
import { SelectComponent, SettingsSwitchComponent } from './settings-controls.js';
import { SettingsSelectCardComponent } from './upstream/settings/shared/settings-select-card.component.js';
import { I18nService } from '@bitwarden/common/platform/abstractions/i18n.service';
import { DesktopLanguage, type LanguageChoice } from './language.js';

export interface Preferences {
  pageSize: number;
  showUsername: boolean;
  lockMinutes: number;
  confirmTrash: boolean;
}

// Only the Desktop timeout presets represented by this client's minute setting.
const timeoutOptions = [
  { label: 'oneMinute', value: '1' },
  { label: 'fiveMinutes', value: '5' },
  { label: 'fifteenMinutes', value: '15' },
  { label: 'thirtyMinutes', value: '30' },
  { label: 'oneHour', value: '60' },
  { label: 'fourHours', value: '240' },
  { label: 'No inactivity timer', value: '0' },
  { label: 'custom', value: 'custom' },
] as const;
type TimeoutPreset = typeof timeoutOptions[number]['value'];

function inRange(value: string, min: number, max: number) {
  return /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
}

@Component({
  standalone: true,
  selector: 'vault-settings',
  imports: [SettingsNavComponent, NativeSettingsSection, SettingsSelectCardComponent, SelectComponent, SettingsSwitchComponent],
  providers: [
    { provide: I18nService, useExisting: DesktopLanguage },
    { provide: SETTINGS_STATE_PAGES, useValue: SETTINGS_PAGES },
    SettingsStateService,
  ],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './settings.html',
})
export class SettingsComponent {
  private readonly state = inject(SettingsStateService);
  readonly language = inject(DesktopLanguage);
  readonly choice = linkedSignal(() => this.language.choice());
  readonly text = (key: string) => this.language.label(key);
  readonly prefs = input.required<Preferences>();
  readonly local = input(false);
  readonly hasPin = input(false);
  readonly pinAction = output<'setup' | 'remove'>();
  readonly changePassword = output<void>();
  readonly quickCopy = input(false);
  readonly quickDraft = linkedSignal(() => this.quickCopy());
  readonly saved = output<Preferences & { quickCopy: boolean; language: LanguageChoice }>();
  readonly cancelled = output<void>();
  readonly section = signal<Section>(SETTINGS_PAGES[0].id);
  readonly selected = signal<SettingsSearchEntry | null>(null);
  readonly current = computed(() => this.selected()?.page ?? this.section());
  readonly query = signal('');
  readonly searching = computed(() => !this.selected() && !!this.query().trim());
  readonly actions = new Map([
    ['language', 'Open language'], ['lockMinutes', 'Open timeout'], ['pin', 'Open PIN'], ['pageSize', 'Open page size'],
    ['changePassword', 'Open password settings'],
    ['showUsername', 'Open usernames'], ['quickCopy', 'Open quick copy'], ['confirmTrash', 'Open trash'],
  ]);
  readonly pageSize = linkedSignal(() => String(this.prefs().pageSize));
  readonly showUsername = linkedSignal(() => this.prefs().showUsername);
  readonly presets = computed(() => timeoutOptions.map(option => ({ ...option, label: this.text(option.label) })));
  readonly preset = linkedSignal<TimeoutPreset>(() => {
    const minutes = String(this.prefs().lockMinutes);
    return timeoutOptions.find(option => option.value === minutes)?.value ?? 'custom';
  });
  readonly customMinutes = linkedSignal(() => String(this.prefs().lockMinutes));
  readonly lockMinutes = computed(() => this.preset() === 'custom' ? this.customMinutes() : this.preset());
  readonly confirmTrash = linkedSignal(() => this.prefs().confirmTrash);
  readonly dirty = computed(() => this.choice() !== this.language.choice() ||
    this.pageSize() !== String(this.prefs().pageSize) ||
    this.showUsername() !== this.prefs().showUsername || this.lockMinutes() !== String(this.prefs().lockMinutes) ||
    this.confirmTrash() !== this.prefs().confirmTrash || this.quickDraft() !== this.quickCopy());

  readonly results = computed(() => {
    const query = this.searching() ? this.query().trim() : '';
    const entries = this.state.entries().filter(entry => this.local() ||
      (entry.id !== 'pin' && entry.id !== 'changePassword'));
    // Search all accessible settings, even when opened from a single section.
    return query
      ? searchSettings(entries, query, this.text)
      : entries.filter(entry => this.current() === 'all' || this.current() === entry.page)
        .map(entry => ({ entry, label: this.text(entry.labelKey) }));
  });

  readonly sections = computed(() => {
    const rows = this.results();
    if (this.searching()) return rows.length ? [{ id: 'search', heading: '', rows }] : [];
    const selection = this.selected();
    return SETTINGS_PAGES.flatMap(page => page.sections.flatMap(section => {
      const visible = rows.filter(({ entry }) =>
        entry.page === page.id && section.settings[entry.id]?.id === entry.id);
      const heading = this.text(section.headingKey) + (selection ? ' · ' + this.text(selection.labelKey) : '');
      return visible.length ? [{ id: section.id, heading, rows: visible }] : [];
    }));
  });

  readonly timeoutError = computed(() => inRange(this.lockMinutes(), 0, 1440) ? '' :
    this.text('Enter a whole number of minutes from 0 to 1440.'));
  readonly error = computed(() => {
    if (!inRange(this.pageSize(), 1, 6)) return this.text('Items per page must be a whole number from 1 to 6.');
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
      language: this.choice(),
      pageSize: Number(this.pageSize()),
      showUsername: this.showUsername(),
      quickCopy: this.quickDraft(),
      lockMinutes: Number(this.lockMinutes()),
      confirmTrash: this.confirmTrash(),
    });
  }
}
