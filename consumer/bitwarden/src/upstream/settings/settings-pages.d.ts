import type { SettingsSection } from './definitions/setting-definition';

// The state service consumes only the page ID and sections. Desktop's runtime
// page registry imports Electron-specific sections, so GTK supplies its own.
export type SettingsPageId = 'general' | 'security';

export interface SettingsPage {
  readonly id: SettingsPageId;
  readonly sections: readonly SettingsSection[];
}
