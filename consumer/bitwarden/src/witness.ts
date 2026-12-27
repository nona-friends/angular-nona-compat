import { openDesktop, type DesktopGui } from './open.js';
import { prepareCsv } from './csv-import.js';
import { parseSync } from './remote-data.js';
import { prepareBackup } from './backup-data.js';
import * as uiLimits from './ui-limits.js';
import { HistorySession, restoreHistory } from './generator-history.js';
import { profileMenu } from './session-profiles.js';

declare const testGui: DesktopGui;
Object.assign(globalThis, { prepareCsv, parseSync, prepareBackup, uiLimits, profileMenu,
  HistorySession, restoreHistory, desktopReady: openDesktop(testGui) });
