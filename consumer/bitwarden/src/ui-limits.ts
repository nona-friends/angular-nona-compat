import type { SendView } from '@bitwarden/sdk-internal';
import type { Folder, VaultItem } from './model.js';

// Nona v0.38.0 counts entry/password text in Unicode code points and
// textview text in UTF-16 code units. Refuse lossy transfers to GTK.
function fits(text: string, multiline: boolean): boolean {
  if (typeof text !== 'string' || text.length > (multiline ? 65535 : 2048)) return false;
  let points = 0;
  for (let i = 0; i < text.length;) {
    const code = text.codePointAt(i)!;
    if (code === 0 || (code >= 0xd800 && code <= 0xdfff)) return false;
    if (!multiline && ++points > 1024) return false;
    i += code > 0xffff ? 2 : 1;
  }
  return true;
}

export function printableEntry(text: string): boolean {
  return fits(text, false);
}

export function printableText(text: string): boolean {
  return fits(text, true);
}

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
