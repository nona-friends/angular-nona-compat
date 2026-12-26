import { openDesktop, type DesktopGui } from './open.js';
import { prepareCsv } from './csv-import.js';

declare const testGui: DesktopGui;
Object.assign(globalThis, { prepareCsv, desktopReady: openDesktop(testGui) });
