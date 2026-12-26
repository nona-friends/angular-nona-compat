import { openNative } from 'angular-nona-compat';
import { VaultDesktop } from './vault.js';

declare const testGui: Parameters<typeof openNative>[0];
Object.assign(globalThis, { desktopReady: openNative(testGui, VaultDesktop, 'vault-desktop') });
