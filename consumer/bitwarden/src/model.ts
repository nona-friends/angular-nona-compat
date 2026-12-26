import { CipherType, FieldType } from '@bitwarden/common/vault/enums';
import { newId } from './sdk.js';

export interface Folder { id: string; name: string; revisionDate?: string }

export interface LoginAddress { uri: string; match?: number }

export interface CustomField {
  name: string;
  value: string;
  type: 0 | 1 | 2 | 3;
  linkedId?: number;
}

export interface VaultItem {
  id: string;
  type: CipherType;
  name: string;
  favorite: boolean;
  folderId: string | null;
  fields: Record<string, string>;
  uriMatch?: number;
  additionalUris?: LoginAddress[];
  reprompt?: boolean;
  customFields?: CustomField[];
  passwordHistory?: { password: string; lastUsedDate: string }[];
  creationDate?: string;
  revisionDate?: string;
  deletedDate?: string;
  archivedDate?: string;
  notes: string;
  archived: boolean;
  deleted: boolean;
}

// Mirror the change rules in the pinned CipherService for this disposable session.
export function recordChanges(before: VaultItem, after: VaultItem): VaultItem {
  const previous = [...(before.passwordHistory ?? [])];
  const remember = (password: string) => previous.unshift({ password, lastUsedDate: new Date().toISOString() });
  if (before.type === CipherType.Login && after.type === CipherType.Login &&
      before.fields.password && before.fields.password !== after.fields.password) {
    remember(before.fields.password);
  }
  for (const field of before.customFields ?? []) {
    if (field.type !== FieldType.Hidden || !field.name || !field.value) continue;
    const matching = after.customFields?.find(f => f.type === FieldType.Hidden && f.name === field.name);
    if (matching?.value !== field.value) remember(field.name + ': ' + field.value);
  }
  return { ...after, passwordHistory: previous.slice(0, 5) };
}

// The filter predicates only need the numeric, individual-vault view. SDK list
// view objects use a different representation and require their own adapter.
export interface CipherViewLike extends VaultItem {
  organizationId?: string;
  collectionIds?: string[];
}

export const CipherViewLikeUtils = {
  getType(item: CipherViewLike) { return item.type; },
};

export function newItem(type: CipherType): VaultItem {
  return { id: '', type, name: '', favorite: false, folderId: null, fields: {},
    notes: '', archived: false, deleted: false };
}

export function sampleVault() {
  const folders = [{ id: 'f1', name: 'Personal' }, { id: 'f2', name: 'Work' }];
  const items: VaultItem[] = [
    { ...newItem(CipherType.Login), id: '1', name: 'Mail', favorite: true, folderId: 'f1',
      fields: { username: 'alex@example.invalid', uri: 'https://mail.example.invalid', password: 'Synthetic only' } },
    { ...newItem(CipherType.SecureNote), id: '2', name: 'Travel checklist', notes: 'Pack headphones' },
    { ...newItem(CipherType.Login), id: '3', name: 'Project board', folderId: 'f2',
      fields: { username: 'dev@example.invalid', uri: 'https://board.example.invalid' } },
    { ...newItem(CipherType.Identity), id: '4', name: 'Personal profile', folderId: 'f1' },
    { ...newItem(CipherType.Card), id: '5', name: 'Example card', fields: { brand: 'Other' } },
    { ...newItem(CipherType.Login), id: '6', name: 'Календарь', folderId: 'f2' },
  ];
  const now = new Date().toISOString();
  const ids = new Map(folders.map(folder => [folder.id, newId()]));
  return {
    folders: folders.map(folder => ({ name: folder.name, id: ids.get(folder.id)!, revisionDate: now })),
    items: items.map(item => ({ ...item, id: newId(), folderId: item.folderId ? ids.get(item.folderId)! : null,
      creationDate: now, revisionDate: now })),
  };
}
