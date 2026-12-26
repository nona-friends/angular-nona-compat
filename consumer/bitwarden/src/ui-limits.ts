import type { SendView } from '@bitwarden/sdk-internal';
import type { Folder, VaultItem } from './model.js';

import { fits, printableEntry } from './native-text.js';
export { printableEntry, printableText } from './native-text.js';

export function validFolderName(name: string): boolean {
  // A folder name is both an editable entry and a dropdown label. Nona
  // reserves the record and unit separators for its dropdown wire format.
  return printableEntry(name) && name.trim().length > 0 && !/[\u001e\u001f]/.test(name) &&
    new TextEncoder().encode(name).length <= 1024;
}

function requireFit(valid: boolean): void {
  if (!valid) throw Error('Text cannot be displayed in the native editor.');
}

// Prefix selectable folder names so they cannot masquerade as actions
// or the unfiltered option. Include those ten UTF-8 bytes in the bound.
export function validSharedName(name: string): boolean {
  return validFolderName(name) && validFolderName('Folder · ' + name);
}

export function assertItemsFit(items: VaultItem[], folders: Folder[]): void {
  for (const folder of folders) requireFit(validFolderName(folder.name));
  for (const item of items) {
    requireFit(printableEntry(item.name) && fits(item.notes, true));
    for (const [key, value] of Object.entries(item.fields)) {
      requireFit(fits(value, key === 'privateKey'));
    }
    for (const address of item.additionalUris ?? []) requireFit(printableEntry(address.uri));
    for (const field of item.customFields ?? []) {
      requireFit(printableEntry(field.name) && printableEntry(field.value));
    }
    for (const previous of item.passwordHistory ?? []) requireFit(printableEntry(previous.password));
  }
}

export function assertSendsFit(sends: SendView[]): void {
  for (const send of sends) {
    requireFit(printableEntry(send.name) && fits(send.text?.text ?? '', true) && fits(send.notes ?? '', true));
  }
}
