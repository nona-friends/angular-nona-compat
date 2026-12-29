import {
  CardLinkedId, CipherRepromptType, CipherType, FieldType, IdentityLinkedId, LoginLinkedId,
} from '@bitwarden/common/vault/enums';
import type {
  CipherId, CipherView, FieldView, FolderId, LinkedIdType, LoginUriView, LoginView, PasswordHistoryView,
  OrganizationId, CollectionId,
} from '@bitwarden/sdk-internal';
import { UriMatchType } from '@bitwarden/sdk-internal';
import type { CustomField, LoginAddress, VaultItem } from './model.js';

// The editor copies items with object spread. Keep SDK-only data on an enumerable
// symbol so those copies retain it without exposing it as an editable field.
// Never persist, JSON-clone or structuredClone a VaultItem. Persist the encrypted
// SDK cipher and rebuild the editor model from the decrypted view.
const metadata = Symbol('cipher metadata');
interface EditorItem extends VaultItem {
  [metadata]?: Pick<CipherView, 'key' | 'permissions' | 'localData' | 'organizationUseTotp'> & {
    id: string;
    organizationId?: string;
    type: CipherType;
    login?: Pick<LoginView, 'uris' | 'autofillOnPageLoad' | 'httpAuthenticationEnabled' | 'passwordRevisionDate'>;
  };
}

export function permitsTeamCode(item: VaultItem) {
  const details = (item as EditorItem)[metadata];
  return !!item.organizationId && details?.organizationId === item.organizationId &&
    details.id === item.id && details.type === CipherType.Login && details.organizationUseTotp === true;
}

const payload = {
  [CipherType.Login]: 'login',
  [CipherType.SecureNote]: 'secureNote',
  [CipherType.Card]: 'card',
  [CipherType.Identity]: 'identity',
  [CipherType.SshKey]: 'sshKey',
  [CipherType.BankAccount]: 'bankAccount',
  [CipherType.DriversLicense]: 'driversLicense',
  [CipherType.Passport]: 'passport',
} as const satisfies Record<CipherType, keyof CipherView>;

// Only these flat string fields are editable. A new field must be handled
// explicitly before we can read and re-encrypt a cipher that uses it.
const direct = {
  login: ['username', 'password', 'totp'],
  secureNote: [],
  card: ['cardholderName', 'number', 'brand', 'expMonth', 'expYear', 'code'],
  identity: ['title', 'firstName', 'middleName', 'lastName', 'username', 'company', 'email', 'phone',
    'ssn', 'passportNumber', 'licenseNumber', 'address1', 'address2', 'address3', 'city', 'state',
    'postalCode', 'country'],
  sshKey: ['privateKey', 'publicKey'],
  bankAccount: ['bankName', 'nameOnAccount', 'accountType', 'accountNumber', 'routingNumber',
    'branchNumber', 'pin', 'swiftCode', 'iban', 'bankContactPhone'],
  driversLicense: ['firstName', 'middleName', 'lastName', 'dateOfBirth', 'licenseNumber',
    'issuingCountry', 'issuingState', 'issuingAuthority', 'licenseClass', 'issueDate', 'expirationDate'],
  passport: ['surname', 'givenName', 'passportNumber', 'passportType', 'nationalIdentificationNumber',
    'dateOfBirth', 'sex', 'birthPlace', 'nationality', 'issuingCountry', 'issuingAuthority',
    'issueDate', 'expirationDate'],
} satisfies { [K in typeof payload[CipherType]]: (keyof NonNullable<CipherView[K]>)[] };

function requireSupported(condition: unknown, reason: string): asserts condition {
  // Error messages must never interpolate field contents, identifiers or keys.
  if (!condition) throw Error('Unsupported vault item: ' + reason);
}

function only(value: object, allowed: readonly string[]) {
  for (const [name, field] of Object.entries(value)) {
    requireSupported(field === undefined || allowed.includes(name), 'unmapped field');
  }
}

function uuid<T extends CipherId | FolderId | OrganizationId | CollectionId | string>(value: unknown): T {
  requireSupported(typeof value === 'string' &&
    /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value), 'invalid UUID');
  return value as unknown as T;
}

function date(value: string) {
  requireSupported(/^\d{4}-\d{2}-\d{2}$/.test(value), 'expected YYYY-MM-DD');
  const parsed = new Date(value + 'T00:00:00Z');
  requireSupported(Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value,
    'invalid calendar date');
}

function timestamp(value: string) {
  requireSupported(typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value),
    'expected RFC3339 timestamp');
  date(value.slice(0, 10));
  return value; // Preserve the SDK's precision and UTC offset.
}

function strings(source: object, names: readonly string[]) {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || !names.includes(key)) continue;
    requireSupported(typeof value === 'string', 'invalid text field');
    if (key === 'dateOfBirth' || key === 'issueDate' || key === 'expirationDate') {
      if (!value) continue; // A cleared optional SDK NaiveDate is absent.
      date(value);
    }
    result[key] = value;
  }
  return result;
}

const linkedIds: Partial<Record<CipherType, readonly LinkedIdType[]>> = {
  [CipherType.Login]: Object.values(LoginLinkedId),
  [CipherType.Card]: Object.values(CardLinkedId),
  [CipherType.Identity]: Object.values(IdentityLinkedId),
};

function customField(field: FieldView | CustomField, type: CipherType): CustomField & {linkedId?: LinkedIdType} {
  only(field, ['type', 'name', 'value', 'linkedId']);
  requireSupported(Object.values(FieldType).includes(field.type), 'unknown custom field type');
  const result: CustomField & {linkedId?: LinkedIdType} = {
    type: field.type, name: field.name ?? '', value: field.value ?? '',
  };
  requireSupported(typeof result.name === 'string' && typeof result.value === 'string', 'invalid custom field');
  if (field.type === FieldType.Linked) {
    const id = linkedIds[type]?.find(candidate => candidate === field.linkedId);
    requireSupported(id !== undefined, 'invalid linked field source');
    result.linkedId = id;
  } else {
    requireSupported(field.linkedId === undefined, 'unexpected linked field source');
  }
  return result;
}

function history(entry: PasswordHistoryView): PasswordHistoryView {
  only(entry, ['password', 'lastUsedDate']);
  requireSupported(typeof entry.password === 'string', 'invalid history entry');
  return { password: entry.password, lastUsedDate: timestamp(entry.lastUsedDate) };
}

function address(item: LoginUriView | LoginAddress): LoginAddress {
  only(item, ['uri', 'match', 'uriChecksum']);
  requireSupported(typeof item.uri === 'string', 'missing login address');
  requireSupported(item.match === undefined || (typeof item.match === 'number' &&
    Object.values(UriMatchType).includes(item.match)), 'unknown address matching rule');
  return { uri: item.uri, match: item.match };
}

/** Local profiles and backups are always personal. Only the authenticated
 * server adapter may supply an organization after checking its membership. */
export function toCipherView(item: VaultItem, owner?: string): CipherView {
  const extra = (item as EditorItem)[metadata];
  requireSupported(item.organizationId === owner && (!extra || extra.organizationId === owner) &&
    Boolean(item.collectionIds?.length) === Boolean(owner), 'invalid owner or collections');
  requireSupported(!extra || (extra.id === item.id && extra.type === item.type), 'changed identity or type');
  const kind = payload[item.type];
  requireSupported(kind, 'unknown cipher type');
  requireSupported(kind === 'login' || (!item.additionalUris?.length && item.uriMatch === undefined),
    'unexpected addresses');
  const special = kind === 'login' ? ['uri'] : kind === 'sshKey' ? ['keyFingerprint'] : [];
  only(item.fields, [...direct[kind], ...special]);
  const fields = strings(item.fields, direct[kind]);
  const now = new Date().toISOString();
  const cipher: CipherView = {
    id: uuid<CipherId>(item.id),
    folderId: item.folderId === null ? undefined : uuid<FolderId>(item.folderId),
    organizationId: owner ? uuid<OrganizationId>(owner) : undefined,
    collectionIds: (item.collectionIds ?? []).map(id => uuid<CollectionId>(id)),
    name: item.name, notes: item.notes || undefined,
    favorite: item.favorite, type: item.type,
    reprompt: item.reprompt ? CipherRepromptType.Password : CipherRepromptType.None,
    edit: true, viewPassword: true,
    organizationUseTotp: extra?.organizationUseTotp ?? false,
    permissions: extra?.permissions && { ...extra.permissions },
    localData: extra?.localData && { ...extra.localData },
    key: extra?.key,
    fields: item.customFields?.map(field => customField(field, item.type)),
    passwordHistory: item.passwordHistory?.map(history),
    creationDate: timestamp(item.creationDate ?? item.revisionDate ?? now),
    revisionDate: timestamp(item.revisionDate ?? now),
    deletedDate: item.deleted ? timestamp(item.deletedDate ?? now) : undefined,
    archivedDate: item.archived ? timestamp(item.archivedDate ?? now) : undefined,
  };
  switch (kind) {
    case 'login': {
      const addresses: LoginAddress[] = [];
      if (item.fields.uri !== undefined) addresses.push({ uri: item.fields.uri, match: item.uriMatch });
      addresses.push(...item.additionalUris ?? []);
      // Keep a checksum only with its original URI. The SDK computes it for new values.
      const original = new Map(extra?.login?.uris?.map(previous => [previous.uri, previous]));
      const uris = addresses.map(row => {
        const value = address(row);
        return { ...value, uriChecksum: original.get(value.uri)?.uriChecksum };
      });
      cipher.login = { ...extra?.login, ...fields, uris };
      break;
    }
    case 'secureNote': cipher.secureNote = { type: 0 }; break;
    case 'sshKey':
      cipher.sshKey = { privateKey: fields.privateKey ?? '', publicKey: fields.publicKey ?? '',
        fingerprint: item.fields.keyFingerprint ?? '' };
      break;
    case 'card': cipher.card = fields; break;
    case 'identity': cipher.identity = fields; break;
    case 'bankAccount': cipher.bankAccount = fields; break;
    case 'driversLicense': cipher.driversLicense = fields; break;
    case 'passport': cipher.passport = fields; break;
  }
  return cipher;
}

/**
 * Only full-access ciphers without attachments or passkeys are editable.
 * Preserve the reprompt flag so the desktop can gate access to the editor.
 */
export function fromCipherView(cipher: CipherView, owner?: string): VaultItem {
  const kind = payload[cipher.type];
  requireSupported(kind, 'unknown cipher type');
  requireSupported(!cipher.partial && cipher.edit === true && cipher.viewPassword === true &&
    (cipher.reprompt === CipherRepromptType.None || cipher.reprompt === CipherRepromptType.Password),
    'restricted or partial cipher');
  requireSupported(cipher.organizationId === owner && Boolean(cipher.collectionIds.length) === Boolean(owner),
    'unexpected organization or collections');
  requireSupported(!cipher.attachments?.length && !cipher.attachmentDecryptionFailures?.length,
    'attachments or decryption failures');
  only(cipher, ['id', 'folderId', 'organizationId', 'collectionIds', 'key', 'name', 'notes', 'type', kind, 'favorite',
    'reprompt', 'organizationUseTotp', 'edit', 'viewPassword', 'permissions', 'localData', 'attachments',
    'attachmentDecryptionFailures', 'fields', 'passwordHistory', 'creationDate', 'revisionDate',
    'deletedDate', 'archivedDate', 'partial']);
  if (cipher.permissions) {
    only(cipher.permissions, ['delete', 'restore']);
    requireSupported(cipher.permissions.delete && cipher.permissions.restore, 'limited permissions');
  }
  if (cipher.localData) only(cipher.localData, ['lastUsedDate', 'lastLaunched']);
  const view = cipher[kind];
  requireSupported(view, 'missing cipher payload');
  const fields = strings(view, direct[kind]);
  const id = uuid<string>(cipher.id);
  const extra: NonNullable<EditorItem[typeof metadata]> = {
    id, type: cipher.type, organizationId: owner, key: cipher.key, organizationUseTotp: cipher.organizationUseTotp,
    permissions: cipher.permissions && { ...cipher.permissions },
    localData: cipher.localData && { ...cipher.localData },
  };
  let addresses: LoginAddress[] = [];
  if (cipher.login) {
    const login = cipher.login;
    only(login, [...direct.login, 'uris', 'passwordRevisionDate', 'autofillOnPageLoad',
      'httpAuthenticationEnabled', 'fido2Credentials']);
    requireSupported(!login.fido2Credentials?.length, 'passkeys');
    addresses = login.uris?.map(address) ?? [];
    if (addresses.length) fields.uri = addresses[0].uri;
    extra.login = {
      uris: login.uris?.map(value => ({ ...value })),
      passwordRevisionDate: login.passwordRevisionDate,
      autofillOnPageLoad: login.autofillOnPageLoad,
      httpAuthenticationEnabled: login.httpAuthenticationEnabled,
    };
  } else if (cipher.sshKey) {
    only(cipher.sshKey, [...direct.sshKey, 'fingerprint']);
    fields.keyFingerprint = cipher.sshKey.fingerprint;
  } else if (cipher.secureNote) {
    only(cipher.secureNote, ['type']);
    requireSupported(cipher.secureNote.type === 0, 'unknown secure note type');
  } else {
    only(view, direct[kind]);
  }
  const item: EditorItem = {
    ...(owner ? { organizationId: uuid<string>(owner), collectionIds: cipher.collectionIds.map(id => uuid<string>(id)) } : {}),
    id, type: cipher.type, name: cipher.name, notes: cipher.notes ?? '', favorite: cipher.favorite,
    reprompt: cipher.reprompt === CipherRepromptType.Password,
    uriMatch: addresses[0]?.match, additionalUris: addresses.slice(1),
    folderId: cipher.folderId === undefined ? null : uuid<string>(cipher.folderId),
    fields, customFields: cipher.fields?.map(field => customField(field, cipher.type)),
    passwordHistory: cipher.passwordHistory?.map(history),
    creationDate: timestamp(cipher.creationDate), revisionDate: timestamp(cipher.revisionDate),
    deleted: cipher.deletedDate !== undefined, archived: cipher.archivedDate !== undefined,
    deletedDate: cipher.deletedDate === undefined ? undefined : timestamp(cipher.deletedDate),
    archivedDate: cipher.archivedDate === undefined ? undefined : timestamp(cipher.archivedDate),
    [metadata]: extra,
  };
  return item;
}
