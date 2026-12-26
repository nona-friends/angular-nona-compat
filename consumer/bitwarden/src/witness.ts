import { openDesktop, type DesktopGui } from './open.js';
import { prepareCsv } from './csv-import.js';
import { parseSync } from './remote-data.js';
import { prepareBackup } from './backup-data.js';
import * as uiLimits from './ui-limits.js';

declare const testGui: DesktopGui;
Object.assign(globalThis, { prepareCsv, parseSync, prepareBackup, uiLimits, desktopReady: openDesktop(testGui) });
