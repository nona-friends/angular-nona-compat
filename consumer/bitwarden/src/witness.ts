import { openDesktop, type DesktopGui } from './open.js';
import { prepareCsv } from './csv-import.js';
import { parseSync } from './remote-data.js';

declare const testGui: DesktopGui;
Object.assign(globalThis, { prepareCsv, parseSync, desktopReady: openDesktop(testGui) });
