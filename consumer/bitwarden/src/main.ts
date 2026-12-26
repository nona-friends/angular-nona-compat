import { openDesktop, type DesktopGui } from './open.js';

declare const process: { getBuiltinModule(name: 'nona:gui'): DesktopGui };

void openDesktop(process.getBuiltinModule('nona:gui')).then(() => console.log('ready'));
