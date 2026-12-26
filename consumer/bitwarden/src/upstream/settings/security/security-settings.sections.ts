import { NativeSettingsSection } from '../../../settings-section.js';
import { settingsSection } from '../definitions/setting-definition.js';

// Native subset consumed by Desktop's unchanged settings-pages.ts.
export const SECURITY_SETTINGS_SECTIONS = [settingsSection({
  id: 'security',
  headingKey: 'security',
  component: NativeSettingsSection,
  settings: {
    lockMinutes: {
      id: 'lockMinutes', labelKey: 'Inactivity timeout (minutes)',
      descriptionKey: 'Lock a profile or end a sample session after 1 to 1440 minutes. Set 0 to disable.',
      keywords: ['lock', 'timeout', 'sign out', 'security', 'never', 'custom'],
    },
    pin: {
      id: 'pin', labelKey: 'unlockWithPin',
      keywords: ['security', 'unlock', 'pin', 'password'],
    },
    changePassword: {
      id: 'changePassword', labelKey: 'changeMasterPassword',
      keywords: ['security', 'password', 'master password'],
    },
  },
})];
