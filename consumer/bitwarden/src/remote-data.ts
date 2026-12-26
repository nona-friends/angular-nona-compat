import {
  AuthType, SendType, type Cipher, type CipherId, type EncString, type Field,
  type Folder, type FolderId, type LinkedIdType, type Login, type Send, type SendId,
  type WrappedAccountCryptographicState,
  type Collection, type CollectionId, type OrganizationId, type UnsignedSharedKey, CollectionType,
  OrganizationUserStatusType, OrganizationUserType, PolicyType, type OrganizationUserPolicyContext,
  type Policy, type PolicyId,
} from '@bitwarden/sdk-internal';
import type { Team } from './sharing.js';
import {
  CardLinkedId, CipherType, FieldType, IdentityLinkedId, isCipherType, LoginLinkedId,
} from '@bitwarden/common/vault/enums';

// Follow SyncResponse, Cipher.toSdkCipher and Send.toSdkSend in the pinned
// clients tree. All encrypted values stay opaque until the caller uses the SDK.
type Row = Record<string, unknown>;

function check(condition: unknown, reason: string): asserts condition {
  // Never include server-supplied data in diagnostics.
  if (!condition) throw Error('Invalid or unsupported sync response: ' + reason);
}

// BaseResponse accepts several casings. Reject ambiguous aliases and unhandled
// non-null properties rather than silently dropping them on the next edit.
function schema(keys: readonly string[]) {
  const names = new Map(keys.map(key => [key.toLowerCase(), key]));
  return (value: unknown): Row => {
    check(value && typeof value === 'object' && !Array.isArray(value), 'object expected');
    const result: Row = Object.create(null);
    for (const [key, field] of Object.entries(value)) {
      const name = names.get(key.toLowerCase());
      if (!name && field == null) continue;
      check(name && !(name in result), 'unknown or duplicate property');
      result[name] = field ?? undefined;
    }
    return result;
  };
}

function string(value: unknown) {
  check(typeof value === 'string' && value.trim().length > 0, 'missing string');
  return value;
}

function encrypted(value: unknown) {
  return string(value) as EncString;
}

function uuid<T extends CipherId | FolderId | SendId | OrganizationId | CollectionId | PolicyId | string>(value: unknown): T {
  const id = string(value).toLowerCase();
  check(/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(id) &&
    id !== '00000000-0000-0000-0000-000000000000', 'invalid UUID');
  return id as unknown as T;
}

function timestamp(value: unknown) {
  const text = string(value);
  check(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(text),
    'invalid timestamp');
  const date = new Date(text.slice(0, 10) + 'T00:00:00Z');
  check(Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text.slice(0, 10),
    'invalid date');
  return text;
}

function boolean(value: unknown) {
  check(typeof value === 'boolean', 'boolean expected');
  return value;
}

function count(value: unknown) {
  check(typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2147483647,
    'invalid count');
  return value;
}

function optional<T>(value: unknown, parse: (input: unknown) => T) {
  return value == null ? undefined : parse(value);
}

function list<T>(value: unknown, parse: (input: unknown) => T) {
  check(Array.isArray(value), 'required array missing');
  return Array.from(value, parse);
}

function empty(...values: unknown[]) {
  check(values.every(v => v == null || (Array.isArray(v) && !v.length)), 'unsupported collection');
}

function flat(keys: readonly string[]) {
  const read = schema(keys);
  return (value: unknown) => {
    const result: Record<string, EncString> = {};
    for (const [key, field] of Object.entries(read(value))) {
      if (field != null) result[key] = encrypted(field);
    }
    return result;
  };
}

const card = flat(['cardholderName', 'number', 'brand', 'expMonth', 'expYear', 'code']);
const identity = flat(['title', 'firstName', 'middleName', 'lastName', 'username', 'company', 'email',
  'phone', 'ssn', 'passportNumber', 'licenseNumber', 'address1', 'address2', 'address3', 'city',
  'state', 'postalCode', 'country']);
const bankAccount = flat(['bankName', 'nameOnAccount', 'accountType', 'accountNumber', 'routingNumber',
  'branchNumber', 'pin', 'swiftCode', 'iban', 'bankContactPhone']);
const driversLicense = flat(['firstName', 'middleName', 'lastName', 'dateOfBirth', 'licenseNumber',
  'issuingCountry', 'issuingState', 'issuingAuthority', 'licenseClass', 'issueDate', 'expirationDate']);
const passport = flat(['surname', 'givenName', 'passportNumber', 'passportType',
  'nationalIdentificationNumber', 'dateOfBirth', 'sex', 'birthPlace', 'nationality', 'issuingCountry',
  'issuingAuthority', 'issueDate', 'expirationDate']);
const loginRow = schema(['username', 'password', 'totp', 'passwordRevisionDate', 'autofillOnPageLoad',
  'httpAuthenticationEnabled', 'uri', 'uris', 'fido2Credentials']);
const addressRow = schema(['uri', 'uriChecksum', 'match']);

function login(value: unknown): Login {
  const row = loginRow(value);
  empty(row.fido2Credentials);
  const uris = optional(row.uris, data => list(data, entry => {
    const address = addressRow(entry);
    const match = optional(address.match, count);
    check(match === undefined || match <= 5, 'unknown URI match');
    return { uri: encrypted(address.uri), match, uriChecksum: optional(address.uriChecksum, encrypted) };
  }));
  if (row.uri != null) check(encrypted(row.uri) === uris?.[0]?.uri, 'conflicting legacy URI');
  return {
    username: optional(row.username, encrypted), password: optional(row.password, encrypted),
    totp: optional(row.totp, encrypted), uris,
    passwordRevisionDate: optional(row.passwordRevisionDate, timestamp),
    autofillOnPageLoad: optional(row.autofillOnPageLoad, boolean),
    httpAuthenticationEnabled: optional(row.httpAuthenticationEnabled, boolean),
  };
}

const noteRow = schema(['type']);
const sshRow = schema(['privateKey', 'publicKey', 'keyFingerprint', 'fingerprint']);
const payload = {
  [CipherType.Login]: 'login', [CipherType.SecureNote]: 'secureNote', [CipherType.Card]: 'card',
  [CipherType.Identity]: 'identity', [CipherType.SshKey]: 'sshKey', [CipherType.BankAccount]: 'bankAccount',
  [CipherType.DriversLicense]: 'driversLicense', [CipherType.Passport]: 'passport',
} as const satisfies Record<CipherType, keyof Cipher>;

function details(kind: typeof payload[CipherType], value: unknown): Partial<Cipher> {
  switch (kind) {
    case 'login': return { login: login(value) };
    case 'secureNote':
      check(noteRow(value).type === 0, 'unsupported secure note');
      return { secureNote: { type: 0 } };
    case 'card': return { card: card(value) };
    case 'identity': return { identity: identity(value) };
    case 'bankAccount': return { bankAccount: bankAccount(value) };
    case 'driversLicense': return { driversLicense: driversLicense(value) };
    case 'passport': return { passport: passport(value) };
    case 'sshKey': {
      const row = sshRow(value);
      check(row.fingerprint == null || row.keyFingerprint == null, 'ambiguous fingerprint');
      return { sshKey: {
        privateKey: encrypted(row.privateKey), publicKey: optional(row.publicKey, encrypted),
        fingerprint: optional(row.keyFingerprint ?? row.fingerprint, encrypted),
      } };
    }
  }
}

const linkedIds: Partial<Record<CipherType, readonly LinkedIdType[]>> = {
  [CipherType.Login]: Object.values(LoginLinkedId),
  [CipherType.Card]: Object.values(CardLinkedId),
  [CipherType.Identity]: Object.values(IdentityLinkedId),
};
const fieldRow = schema(['name', 'value', 'type', 'linkedId']);
const historyRow = schema(['password', 'lastUsedDate']);

function field(value: unknown, owner: CipherType): Field {
  const row = fieldRow(value);
  const type = Object.values(FieldType).find(t => t === row.type);
  check(type !== undefined, 'unknown custom field');
  const linkedId = linkedIds[owner]?.find(id => id === row.linkedId);
  check(type === FieldType.Linked ? linkedId !== undefined : row.linkedId == null, 'invalid linked field');
  return { type, linkedId, name: optional(row.name, encrypted), value: optional(row.value, encrypted) };
}

const permissionsRow = schema(['delete', 'restore']);
const cipherRow = schema(['object', 'id', 'organizationId', 'folderId', 'collectionIds', 'key', 'name',
  'notes', 'type', 'favorite', 'reprompt', 'organizationUseTotp', 'edit', 'permissions', 'viewPassword',
  'attachments', 'fields', 'passwordHistory', 'creationDate', 'revisionDate', 'deletedDate',
  'archivedDate', 'data', 'partialData', ...Object.values(payload)]);

function cipher(value: unknown): Cipher {
  const row = cipherRow(value);
  check(row.object == null || row.object === 'cipher' || row.object === 'cipherDetails', 'unexpected cipher');
  const type = row.type;
  check(isCipherType(type), 'unknown cipher type');
  empty(row.attachments);
  const organizationId = optional(row.organizationId, uuid<OrganizationId>);
  const collectionIds = optional(row.collectionIds, data => list(data, uuid<CollectionId>)) ?? [];
  check(Boolean(organizationId) === Boolean(collectionIds.length) &&
    new Set(collectionIds).size === collectionIds.length, 'inconsistent collection membership');
  check(row.partialData == null && row.edit === true && (row.viewPassword ?? !organizationId) === true,
    'restricted cipher');
  const permissions = optional(row.permissions, data => {
    const rights = permissionsRow(data);
    check(rights.delete === true && rights.restore === true, 'limited permissions');
    return { delete: true, restore: true };
  });
  const reprompt = row.reprompt ?? 0;
  if (organizationId) check(permissions && row.archivedDate == null, 'unsupported organization permissions');
  check(reprompt === 0 || reprompt === 1, 'unknown reprompt');
  const kind = payload[type];
  const data = optional(row.data, string);
  for (const key of Object.values(payload)) {
    check(row[key] == null || (!data && key === kind), 'inconsistent cipher payload');
  }
  if (data) {
    // Preserve the sealed blob verbatim. The SDK must open it before commit.
    check(row.key != null && row.notes == null, 'inconsistent blob cipher');
    empty(row.fields, row.passwordHistory);
  } else {
    check(row.name != null && row[kind] != null, 'incomplete cipher');
  }
  return {
    id: uuid<CipherId>(row.id), folderId: optional(row.folderId, uuid<FolderId>), collectionIds, organizationId,
    key: optional(row.key, encrypted), name: optional(row.name, encrypted), notes: optional(row.notes, encrypted),
    type, data, ...(data ? {} : details(kind, row[kind])),
    favorite: boolean(row.favorite ?? false), reprompt,
    organizationUseTotp: boolean(row.organizationUseTotp ?? false), edit: true, viewPassword: true, permissions,
    fields: optional(row.fields, entries => list(entries, entry => field(entry, type))),
    passwordHistory: optional(row.passwordHistory, entries => list(entries, entry => {
      const history = historyRow(entry);
      return { password: encrypted(history.password), lastUsedDate: timestamp(history.lastUsedDate) };
    })),
    creationDate: timestamp(row.creationDate), revisionDate: timestamp(row.revisionDate),
    deletedDate: optional(row.deletedDate, timestamp), archivedDate: optional(row.archivedDate, timestamp),
  };
}

const folderRow = schema(['object', 'id', 'name', 'revisionDate']);
function folder(value: unknown): Folder {
  const row = folderRow(value);
  check(row.object == null || row.object === 'folder', 'unexpected folder');
  return { id: uuid<FolderId>(row.id), name: encrypted(row.name), revisionDate: timestamp(row.revisionDate) };
}

const sendRow = schema(['object', 'id', 'accessId', 'name', 'notes', 'key', 'password', 'type', 'file',
  'text', 'data', 'maxAccessCount', 'accessCount', 'disabled', 'hideEmail', 'revisionDate',
  'deletionDate', 'expirationDate', 'emails', 'authType']);
const textRow = schema(['text', 'hidden']);
function send(value: unknown): Send {
  const row = sendRow(value);
  check(row.object == null || row.object === 'send', 'unexpected Send');
  // On the API wire 0 means Text and 2 means None. Do not default a
  // missing authType or confuse Email (0) with an unauthenticated Send.
  check(row.type === 0 && row.authType === 2 && row.file == null && row.data == null &&
    row.password == null && row.emails == null, 'unsupported Send type or authentication');
  const text = textRow(row.text);
  return {
    id: uuid<SendId>(row.id), accessId: optional(row.accessId, string), name: encrypted(row.name),
    notes: optional(row.notes, encrypted), key: encrypted(row.key), password: undefined, emails: undefined,
    type: SendType.Text, authType: AuthType.None, file: undefined, data: undefined,
    text: { text: optional(text.text, encrypted), hidden: boolean(text.hidden ?? false) },
    maxAccessCount: optional(row.maxAccessCount, count), accessCount: count(row.accessCount),
    disabled: boolean(row.disabled ?? false), hideEmail: boolean(row.hideEmail ?? false),
    revisionDate: timestamp(row.revisionDate), deletionDate: timestamp(row.deletionDate),
    expirationDate: optional(row.expirationDate, timestamp),
  };
}

const syncRow = schema(['object', 'profile', 'folders', 'ciphers', 'sends', 'collections', 'policies',
  'policiesNew', 'domains', 'userDecryption']);
const profileRow = schema(['object', 'id', 'name', 'email', 'emailVerified', 'premium',
  'premiumFromOrganization', 'premiumTrialEndDate', 'culture', 'twoFactorEnabled', 'key', 'avatarColor',
  'creationDate', 'privateKey', 'accountKeys', 'securityStamp', 'forcePasswordReset', 'usesKeyConnector',
  'verifyDevices', 'organizations', 'organizationsNew', 'providers', 'providerOrganizations']);
const accountKeysRow = schema(['publicKeyEncryptionKeyPair', 'signatureKeyPair', 'securityState']);
const pairRow = schema(['publicKey', 'wrappedPrivateKey', 'signedPublicKey']);
const signatureRow = schema(['signatureAlgorithm', 'verifyingKey', 'wrappedSigningKey']);
const securityRow = schema(['securityState', 'securityVersion']);
const decryptionRow = schema(['masterPasswordUnlock', 'webAuthnPrfOptions', 'v2UpgradeToken', 'userKeyId']);

function ids(rows: { id?: unknown }[]) {
  const result = new Set(rows.map(row => row.id));
  check(result.size === rows.length, 'duplicate identifier');
  return result;
}

export type AccountV2 = Extract<WrappedAccountCryptographicState, {V2: unknown}>['V2'];

// This client cannot handle key rotation. Bind all SDK inputs from the
// snapshot to the account state already opened by the credential flow.
export function checkAccountKeys(value: unknown, expected: AccountV2) {
  const keys = accountKeysRow(value);
  const pair = pairRow(keys.publicKeyEncryptionKeyPair);
  const signature = signatureRow(keys.signatureKeyPair);
  const state = securityRow(keys.securityState);
  check(string(pair.wrappedPrivateKey) === expected.private_key &&
    string(pair.signedPublicKey) === String(expected.signed_public_key) &&
    string(signature.wrappedSigningKey) === expected.signing_key &&
    string(state.securityState) === expected.security_state, 'account keys changed');
}

const membershipRow = schema(['id', 'organizationUserId', 'userId', 'key', 'name', 'type', 'status', 'enabled',
  'hasPublicAndPrivateKeys', 'usePasswordManager', 'permissions', 'limitCollectionCreation',
  'limitCollectionDeletion', 'limitItemDeletion', 'useMyItems', 'usePolicies', 'isProviderUser']);
const policyRow = schema(['id', 'organizationId', 'type', 'enabled', 'data', 'revisionDate']);
const ownershipData = schema(['enableIndividualItemsTransfer']);
const collectionRow = schema(['id', 'object', 'organizationId', 'name', 'externalId', 'type',
  'hidePasswords', 'readOnly', 'manage', 'defaultUserCollectionEmail', 'hasEnabledAccessRule']);

// Only two fixture profiles are supported. Match the role, policy and
// collection grants independently before handing the snapshot to the SDK.
function sharing(profile: Row, sync: Row, expectedId: string) {
  const organizationKeys = new Map<OrganizationId, UnsignedSharedKey>();
  const contexts: OrganizationUserPolicyContext[] = [];
  let managedId: OrganizationId | undefined;
  const memberIds = new Set<string>();
  const teams: Team[] = list(profile.organizations === undefined ? [] : profile.organizations, raw => {
    const row = membershipRow(raw);
    const id = uuid<OrganizationId>(row.id);
    const memberId = uuid<string>(row.organizationUserId);
    const name = string(row.name);
    const managed = row.type === OrganizationUserType.User;
    check(managed || row.type === OrganizationUserType.Owner, 'unsupported role');
    check(uuid<string>(row.userId) === expectedId && row.status === OrganizationUserStatusType.Confirmed &&
      row.enabled === true && row.hasPublicAndPrivateKeys === true && row.usePasswordManager === true &&
      row.useMyItems === managed && row.limitCollectionCreation === managed &&
      row.limitCollectionDeletion === managed && row.limitItemDeletion === false &&
      /^Test team [1-3]$/.test(name), 'unsupported organization membership');
    if (managed) {
      check(!managedId && row.usePolicies === true && row.isProviderUser === false, 'unsupported managed member');
      managedId = id;
    } else check(row.usePolicies === undefined && row.isProviderUser === undefined, 'unsupported owner flags');
    contexts.push({ id, role: managed ? OrganizationUserType.User : OrganizationUserType.Owner,
      status: OrganizationUserStatusType.Confirmed, usePolicies: managed, enabled: true, isProviderUser: false });
    schema([])(row.permissions);
    check(!organizationKeys.has(id) && !memberIds.has(memberId), 'duplicate organization');
    memberIds.add(memberId);
    organizationKeys.set(id, string(row.key) as UnsignedSharedKey);
    return { id: String(id), name, memberId };
  });
  check(teams.length <= 3 && new Set(teams.map(row => row.name)).size === teams.length, 'ambiguous teams');
  const policies = list(sync.policies ?? [], (value): Policy => {
    const row = policyRow(value);
    const organizationId = uuid<OrganizationId>(row.organizationId);
    check(organizationId === managedId && row.type === PolicyType.OrganizationDataOwnership &&
      row.enabled === true && ownershipData(row.data).enableIndividualItemsTransfer === false,
      'unsupported ownership policy');
    return { id: uuid<PolicyId>(row.id), organizationId, type: row.type, enabled: true,
      data: JSON.stringify({ enableIndividualItemsTransfer: false }), revisionDate: timestamp(row.revisionDate) };
  });
  check(policies.length === (managedId ? 1 : 0), 'missing or ambiguous ownership policy');
  const member = teams.find(team => team.id === String(managedId));
  const collections = list(sync.collections === undefined && !teams.length ? [] : sync.collections, (value): Collection => {
    const row = collectionRow(value);
    const organizationId = uuid<OrganizationId>(row.organizationId);
    const id = uuid<CollectionId>(row.id);
    const managed = organizationId === managedId;
    check(organizationKeys.has(organizationId) && row.object === 'collectionDetails' &&
      (row.type === CollectionType.SharedCollection || (managed && row.type === CollectionType.DefaultUserCollection)) &&
      row.manage === !managed && row.readOnly === false &&
      row.hidePasswords === false && row.hasEnabledAccessRule === false && row.externalId == null &&
      row.defaultUserCollectionEmail == null, 'unsupported or restricted collection');
    if (row.type === CollectionType.DefaultUserCollection) {
      check(member && !member.myItemsId, 'ambiguous default collection');
      member.myItemsId = String(id);
    }
    return {
      id, organizationId, name: encrypted(row.name), externalId: undefined,
      type: row.type, manage: !managed, readOnly: false, hidePasswords: false,
      hasEnabledAccessRule: false, defaultUserCollectionEmail: undefined,
    };
  });
  ids(collections);
  check(!managedId || member?.myItemsId, 'missing default collection');
  return { teams, organizationKeys, collections, policies, contexts };
}

/** Stage a full /api/sync snapshot. The caller must decrypt and
 * validate every record with the SDK before replacing any local state. */
export function parseSync(value: unknown, expectedId: string, email: string, account?: AccountV2) {
  const sync = syncRow(value);
  check(sync.object == null || sync.object === 'sync', 'unexpected response');
  const profile = profileRow(sync.profile);
  check(profile.object == null || profile.object === 'profile', 'unexpected profile');
  check(uuid<string>(profile.id) === uuid<string>(expectedId) &&
    string(profile.email).trim().toLowerCase() === string(email).trim().toLowerCase(), 'account mismatch');
  empty(profile.organizationsNew, profile.providers, profile.providerOrganizations, sync.policiesNew);
  check((profile.forcePasswordReset ?? false) === false && (profile.usesKeyConnector ?? false) === false,
    'unsupported account state');
  const keys = optional(profile.accountKeys, accountKeysRow);
  const decryption = optional(sync.userDecryption, decryptionRow);
  check(decryption?.v2UpgradeToken == null, 'account upgrade required');
  if (account) {
    checkAccountKeys(keys, account);
  } else if (keys) {
    check(keys.signatureKeyPair == null && keys.securityState == null, 'unsupported account version');
    const pair = pairRow(keys.publicKeyEncryptionKeyPair);
    string(pair.publicKey);
    string(pair.wrappedPrivateKey);
    check(pair.signedPublicKey == null, 'unsupported account version');
  }

  // Missing arrays are never treated as an instruction to erase a local table.
  const folders = list(sync.folders, folder);
  const folderIds = ids(folders);
  const ciphers = list(sync.ciphers, cipher);
  ids(ciphers);
  const shared = sharing(profile, sync, uuid<string>(expectedId));
  const owners = new Map(shared.collections.map(row => [row.id, row.organizationId]));
  for (const item of ciphers) {
    check(item.folderId == null || folderIds.has(item.folderId), 'unknown folder');
    check(item.collectionIds.every(id => owners.get(id) === item.organizationId), 'unknown or foreign collection');
  }
  const sends = list(sync.sends, send);
  ids(sends);
  return { ciphers, folders, sends, ...shared };
}
