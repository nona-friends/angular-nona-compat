import { CipherType } from '@bitwarden/common/vault/enums';

export interface Folder { id: string; name: string }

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
  customFields?: CustomField[];
  notes: string;
  archived: boolean;
  deleted: boolean;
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
  return { folders, items };
}
