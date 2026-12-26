import { openNative } from 'angular-nona-compat';
import { VaultDesktop } from './vault.js';

declare const process: { getBuiltinModule(name: 'nona:gui'): Parameters<typeof openNative>[0] };

void openNative(process.getBuiltinModule('nona:gui'), VaultDesktop, 'vault-desktop',
  { title: 'Vault workspace · Offline preview', width: 980, height: 740 })
  .then(() => console.log('ready'));
