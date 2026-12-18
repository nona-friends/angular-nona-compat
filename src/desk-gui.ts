import { openNativeDesk } from './desk.js';
import type { Gui } from './scene.js';
declare const process: { getBuiltinModule(name: string): Gui };
void openNativeDesk(process.getBuiltinModule('nona:gui')).then(() => console.log('ready'));
