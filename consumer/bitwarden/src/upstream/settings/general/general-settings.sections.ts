import { NativeSettingsSection } from '../../../settings-section.js';
import { settingsSection } from '../definitions/setting-definition.js';
import { APPEARANCE_SETTINGS } from './appearance.js';

// Native subset consumed by Desktop's unchanged settings-pages.ts.
export const GENERAL_SETTINGS_SECTIONS = [settingsSection({
  id: 'appearance',
  headingKey: 'Appearance',
  component: NativeSettingsSection,
  settings: {
    language: { ...APPEARANCE_SETTINGS.language, descriptionKey: 'languageHelp' },
  },
}), settingsSection({
  id: 'general',
  headingKey: 'general',
  component: NativeSettingsSection,
  settings: {
    pageSize: {
      id: 'pageSize', labelKey: 'Items per page',
      descriptionKey: 'Display 1 to 6 items in the vault list.',
      keywords: ['page size', 'rows', 'pagination'],
    },
    showUsername: {
      id: 'showUsername', labelKey: 'Show usernames',
      keywords: ['display', 'email', 'login', 'vault list'],
    },
    quickCopy: {
      id: 'quickCopy', labelKey: 'Show quick copy actions in vault',
      descriptionKey: 'Show separate clipboard buttons for login and card fields until the application closes.',
      keywords: ['clipboard', 'quick copy', 'vault display'],
    },
    confirmTrash: {
      id: 'confirmTrash', labelKey: 'Confirm before moving to trash',
      keywords: ['delete', 'remove', 'confirmation'],
    },
  },
})];
