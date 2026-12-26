import {
  CardLinkedId, CipherType, FieldType, IdentityLinkedId, LoginLinkedId,
} from '@bitwarden/common/vault/enums';
import type {
  CipherId, CipherView, FieldView, FolderId, LinkedIdType, LoginView, PasswordHistoryView,
} from '@bitwarden/sdk-internal';
import type { CustomField, VaultItem } from './model.js';

// The editor copies items with object spread. Keep SDK-only data on an enumerable
// symbol so those copies retain it without exposing it as an editable field.
// Never persist, JSON-clone or structuredClone a VaultItem. Persist the encrypted
// SDK cipher and rebuild the editor model from the decrypted view.
const metadata = Symbol('cipher metadata');
interface EditorItem extends VaultItem {
  [metadata]?: Pick<CipherView, 'key' | 'permissions' | 'localData' | 'organizationUseTotp'> & {
    id: string;
    type: CipherType;
    login?: Pick<LoginView, 'uris' | 'autofillOnPageLoad' | 'httpAuthenticationEnabled' | 'passwordRevisionDate'>;
  };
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

function uuid<T extends CipherId | FolderId | string>(value: unknown): T {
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

/** Map an editable, personal item. The caller manages revision dates on edits. */
export function toCipherView(item: VaultItem): CipherView {
  const extra = (item as EditorItem)[metadata];
  requireSupported(!extra || (extra.id === item.id && extra.type === item.type), 'changed identity or type');
  const kind = payload[item.type];
  requireSupported(kind, 'unknown cipher type');
  const special = kind === 'login' ? ['uri'] : kind === 'sshKey' ? ['keyFingerprint'] : [];
  only(item.fields, [...direct[kind], ...special]);
  const fields = strings(item.fields, direct[kind]);
  const now = new Date().toISOString();
  const cipher: CipherView = {
    id: uuid<CipherId>(item.id),
    folderId: item.folderId === null ? undefined : uuid<FolderId>(item.folderId),
    collectionIds: [], name: item.name, notes: item.notes || undefined,
    favorite: item.favorite, type: item.type, reprompt: 0, edit: true, viewPassword: true,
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
      const uri = item.fields.uri;
      const original = extra?.login?.uris?.[0];
      // The SDK recomputes the checksum when the address changes.
      cipher.login = { ...extra?.login, ...fields, uris: uri === undefined ? [] : [
        original && original.uri === uri ? { ...original } : { uri, match: original?.match },
      ] };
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
 * Restricted or partial views must never become unrestricted editor input.
 * This editor supports one URI, personal ownership and no attachments or
 * passkeys. Reject unrepresented data before showing an editable record.
 */
export function fromCipherView(cipher: CipherView): VaultItem {
  const kind = payload[cipher.type];
  requireSupported(kind, 'unknown cipher type');
  requireSupported(!cipher.partial && cipher.edit === true && cipher.viewPassword === true &&
    cipher.reprompt === 0, 'restricted or partial cipher');
  requireSupported(cipher.collectionIds.length === 0 && cipher.organizationId === undefined,
    'shared or organization cipher');
  requireSupported(!cipher.attachments?.length && !cipher.attachmentDecryptionFailures?.length,
    'attachments or decryption failures');
  only(cipher, ['id', 'folderId', 'collectionIds', 'key', 'name', 'notes', 'type', kind, 'favorite',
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
    id, type: cipher.type, key: cipher.key, organizationUseTotp: cipher.organizationUseTotp,
    permissions: cipher.permissions && { ...cipher.permissions },
    localData: cipher.localData && { ...cipher.localData },
  };
  if (cipher.login) {
    const login = cipher.login;
    only(login, [...direct.login, 'uris', 'passwordRevisionDate', 'autofillOnPageLoad',
      'httpAuthenticationEnabled', 'fido2Credentials']);
    requireSupported(!login.fido2Credentials?.length, 'passkeys');
    requireSupported((login.uris?.length ?? 0) <= 1, 'multiple login addresses');
    const address = login.uris?.[0];
    if (address) {
      only(address, ['uri', 'match', 'uriChecksum']);
      requireSupported(typeof address.uri === 'string', 'missing login address');
      fields.uri = address.uri;
    }
    extra.login = {
      uris: address ? [{ ...address }] : [],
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
    id, type: cipher.type, name: cipher.name, notes: cipher.notes ?? '', favorite: cipher.favorite,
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
