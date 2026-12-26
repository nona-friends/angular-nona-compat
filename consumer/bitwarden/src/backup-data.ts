import { CipherRepromptType, CipherType, FieldType } from '@bitwarden/common/vault/enums';
import { toCipherView } from './cipher-map.js';
import { newItem, type CustomField, type Folder, type VaultItem } from './model.js';
import { newId } from './sdk.js';
import { assertItemsFit } from './ui-limits.js';

// Personal JsonExport from sdk-internal e5d44db, bitwarden-exporters/src/json.rs.
// The exporter writes optional properties as null except for unused payloads
// and an empty fields list. It omits archive status and cipher types 6–8.
type Row = Record<string, unknown>;
const limit = 1000;
const payload = {
  [CipherType.Login]: 'login', [CipherType.SecureNote]: 'secureNote',
  [CipherType.Card]: 'card', [CipherType.Identity]: 'identity', [CipherType.SshKey]: 'sshKey',
} as const;
const card = ['cardholderName', 'expMonth', 'expYear', 'code', 'brand', 'number'];
const identity = ['title', 'firstName', 'middleName', 'lastName', 'address1', 'address2', 'address3',
  'city', 'state', 'postalCode', 'country', 'company', 'email', 'phone', 'ssn', 'username',
  'passportNumber', 'licenseNumber'];
const ssh = ['privateKey', 'publicKey', 'keyFingerprint'];

function check(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid backup data.');
}

function row(value: unknown, required: string[], optional: string[] = []): Row {
  check(value && typeof value === 'object' && !Array.isArray(value));
  const names = Object.keys(value);
  check(required.every(key => names.includes(key)) &&
    names.every(key => required.includes(key) || optional.includes(key)));
  return value as Row;
}

function list(value: unknown, max = limit): unknown[] {
  check(Array.isArray(value) && value.length <= max);
  return Array.from(value);
}

function text(value: unknown, required = false) {
  check(typeof value === 'string' && !/[\0\uD800-\uDFFF]/u.test(value) && (!required || value.trim()));
  return value;
}

function uuid(value: unknown) {
  const id = text(value).toLowerCase();
  check(/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(id) &&
    id !== '00000000-0000-0000-0000-000000000000');
  return id;
}

function timestamp(value: unknown) {
  const date = text(value);
  check(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(date) &&
    new Date(date).toISOString() === date);
  return date;
}

function custom(value: unknown): CustomField {
  const field = row(value, ['type', 'name', 'value', 'linkedId']);
  const type = Object.values(FieldType).find(t => t === field.type);
  check(type !== undefined);
  const content = field.value === null ? '' : text(field.value);
  const result: CustomField = { type, name: text(field.name, true), value: content };
  if (type === FieldType.Linked) {
    check(typeof field.linkedId === 'number' && content === '');
    result.linkedId = field.linkedId;
  } else {
    check(field.linkedId === null);
    if (type === FieldType.Boolean) check(content === 'true' || content === 'false');
  }
  return result;
}

function details(item: VaultItem, data: unknown) {
  if (item.type === CipherType.SecureNote) {
    check(row(data, ['type']).type === 0);
    return;
  }
  if (item.type === CipherType.Login) {
    const login = row(data, ['username', 'password', 'uris', 'totp', 'fido2Credentials']);
    list(login.fido2Credentials, 0);
    for (const key of ['username', 'password', 'totp']) {
      if (login[key] !== null) item.fields[key] = text(login[key]);
    }
    const [first, ...rest] = list(login.uris, 100).map(entry => {
      const address = row(entry, ['uri', 'match']);
      check(address.match === null || typeof address.match === 'number');
      return { uri: text(address.uri, true), match: address.match ?? undefined };
    });
    if (first) {
      item.fields.uri = first.uri;
      item.uriMatch = first.match;
      item.additionalUris = rest;
    }
    return;
  }
  const keys = item.type === CipherType.Card ? card : item.type === CipherType.Identity ? identity : ssh;
  const values = row(data, keys);
  for (const key of keys) {
    if (values[key] !== null || item.type === CipherType.SshKey) item.fields[key] = text(values[key]);
  }
}

function prepare(value: unknown, existing: Folder[]) {
  const root = row(value, ['encrypted', 'folders', 'items']);
  check(root.encrypted === false);
  const sourceFolders = list(root.folders);
  const sourceItems = list(root.items);
  const folders: Folder[] = [];
  const existingByName = new Map<string, Folder>();
  const existingIds = new Set<string>();
  const names = new Set<string>();
  const mapping = new Map<string, string>();
  const folderKey = (name: string) => name.trim().toLowerCase();
  for (const folder of existing) {
    const key = folderKey(text(folder.name, true));
    const id = uuid(folder.id);
    check(!existingByName.has(key) && !existingIds.has(id));
    existingByName.set(key, folder);
    existingIds.add(id);
  }
  const now = new Date().toISOString();
  for (const entry of sourceFolders) {
    const folder = row(entry, ['id', 'name']);
    const source = uuid(folder.id);
    const name = text(folder.name, true);
    const key = folderKey(name);
    const reuse = existingByName.get(key);
    check(!mapping.has(source) && !names.has(key) && (!reuse || reuse.name === name));
    check(!existingIds.has(source) || reuse?.id.toLowerCase() === source);
    names.add(key);
    const id = reuse?.id ?? newId();
    mapping.set(source, id);
    if (!reuse) folders.push({ id, name, revisionDate: now });
  }

  const seen = new Set<string>();
  const items = sourceItems.map(entry => {
    const data = row(entry, ['id', 'folderId', 'organizationId', 'collectionIds', 'name', 'notes', 'type',
      'favorite', 'reprompt', 'passwordHistory', 'revisionDate', 'creationDate', 'deletedDate'],
      ['fields', ...Object.values(payload)]);
    const source = uuid(data.id);
    check(!seen.has(source) && !mapping.has(source));
    seen.add(source);
    check(data.organizationId === null && data.collectionIds === null && typeof data.favorite === 'boolean');
    check(data.reprompt === CipherRepromptType.None || data.reprompt === CipherRepromptType.Password);
    const type = data.type;
    check(type === CipherType.Login || type === CipherType.SecureNote || type === CipherType.Card ||
      type === CipherType.Identity || type === CipherType.SshKey);
    const kinds = Object.values(payload).filter(key => Object.prototype.hasOwnProperty.call(data, key));
    check(kinds.length === 1 && kinds[0] === payload[type]);
    const item = newItem(type);
    item.id = newId();
    if (data.folderId !== null) {
      const folder = mapping.get(uuid(data.folderId));
      check(folder);
      item.folderId = folder;
    }
    item.name = text(data.name, true);
    item.notes = data.notes === null ? '' : text(data.notes);
    item.favorite = data.favorite;
    item.reprompt = data.reprompt === CipherRepromptType.Password;
    item.creationDate = timestamp(data.creationDate);
    item.revisionDate = timestamp(data.revisionDate);
    item.deleted = data.deletedDate !== null;
    if (item.deleted) item.deletedDate = timestamp(data.deletedDate);
    if (Object.prototype.hasOwnProperty.call(data, 'fields')) item.customFields = list(data.fields, 100).map(custom);
    if (data.passwordHistory !== null) {
      item.passwordHistory = list(data.passwordHistory, 5).map(value => {
        const history = row(value, ['password', 'lastUsedDate']);
        return { password: text(history.password), lastUsedDate: timestamp(history.lastUsedDate) };
      });
    }
    details(item, data[payload[type]]);
    // Reuse the editor's checks for linked sources, match rules and SDK compatibility.
    toCipherView(item);
    return item;
  });
  assertItemsFit(items, folders);
  return { items, folders };
}

/** Stage already decoded personal test records. No mutation or persistence. */
export function prepareBackup(value: unknown, existingFolders: Folder[]): { items: VaultItem[]; folders: Folder[] } {
  try { return prepare(value, existingFolders); }
  catch { throw Error('Invalid or unsupported personal backup.'); }
}
