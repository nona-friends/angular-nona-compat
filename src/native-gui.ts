import { openNative } from './native.js';
import type { Gui } from './scene.js';
declare const process: { getBuiltinModule(name: string): Gui };
void openNative(process.getBuiltinModule('nona:gui')).then(() => console.log('ready'));
