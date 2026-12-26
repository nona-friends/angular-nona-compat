// The desktop search algorithm consumes only these declarations. Keeping them
// independent of section components avoids importing Electron's settings setup.
export interface SettingsSearchEntry {
  readonly id: string;
  readonly page: 'general' | 'security';
  readonly labelKey: string;
  readonly descriptionKey?: string;
  readonly keywords?: readonly string[];
}
