import { openNative } from 'angular-nona-compat';
import { effect } from '@angular/core';
import { CipherType } from '@bitwarden/common/vault/enums';
import { VaultDesktop } from './vault.js';
import { prepareTranslations } from './language.js';
import type { CopyField } from './copy.js';
import { testOrigin } from '@bitwarden/sdk-internal/nona-http.js';

export type DesktopGui = Parameters<typeof openNative>[0];

export async function openDesktop(gui: DesktopGui) {
  await prepareTranslations();
  const app = await openNative(gui, VaultDesktop, 'vault-desktop',
    { title: testOrigin() ? 'Vault workspace · Isolated service' : 'Vault workspace · Offline preview',
      width: 1180, height: 820, scroll: { minWidth: 1148 } });
  const view = app.instance as VaultDesktop;
  // Match the Linux accelerators from the pinned Desktop main menu. Nona
  // uses GDK keyvals and modifier masks. A shortcut consumes the original key.
  const shortcuts: [string, () => void][] = [
    ['f', () => view.focusSearch()],
    ['g', () => view.screen.set('generator')],
    [',', () => view.screen.set('settings')],
    ['n', () => view.create(CipherType.Login)],
    ['L', () => view.create(CipherType.Login)],
    ['C', () => view.create(CipherType.Card)],
    ['I', () => view.create(CipherType.Identity)],
    ['S', () => view.create(CipherType.SecureNote)],
    ['K', () => view.create(CipherType.SshKey)],
  ];
  try {
    // Only screen transitions reset the viewport. Search changes, typing
    // and background sync leave the current reading position alone.
    effect(() => {
      view.screen();
      view.switchMenu();
      view.pinPrompt();
      view.displayedLink();
      view.receivedSend();
      view.copyRequest();
      view.passkeyPrompt();
      app.scrollToStart();
    }, { injector: app.app.injector });
    // These accelerators consume native keystrokes. Release them during
    // prompts, on other pages and for fields that the saved login lacks.
    const copyKeys: [string, CopyField][] = [['u', 'username'], ['p', 'password'], ['t', 'totp']];
    effect(onCleanup => {
      const fields = view.editorCopyFields();
      for (const [key, field] of copyKeys) {
        if (fields.includes(field)) {
          onCleanup(app.addShortcut(key.charCodeAt(0), 4, () => view.copySavedField(field)));
        }
      }
    }, { injector: app.app.injector });
    // There is only one unlocked vault at a time.
    app.addShortcut('l'.charCodeAt(0), 4, () => view.lock());
    for (const [key, action] of shortcuts) {
      const modifiers = key === key.toLowerCase() ? 4 : 5;
      app.addShortcut(key.charCodeAt(0), modifiers, () => {
        if (view.screen() !== 'list' || view.switchMenu() || view.busy()) return;
        view.activity();
        action();
      });
    }
    return app;
  } catch (error) {
    app.close();
    throw error;
  }
}
