import {
  ManagedSettingsClient, PasswordManagerClient, PublicKeyEncryptionAlgorithm, PureCrypto, isEncryptionSettingsError,
  type Cipher, type EncString, type Folder as SdkFolder, type FolderId, type Kdf,
  type LocalUserDataKeyState, type Repository, type UserId, type EnrollPinResponse,
} from '@bitwarden/sdk-internal';
import { fromCipherView, toCipherView } from './cipher-map.js';
import type { Folder, VaultItem } from './model.js';
import { restoreHistory, type HistoryRecord } from './generator-history.js';
import { newId } from './sdk.js';
import type { Preferences } from './settings.js';
import { type ProfileStorage, validAlias } from './storage.js';
import { exportPersonal } from './protected-export.js';
import { assertItemsFit } from './ui-limits.js';
import { UnlockMethod } from './upstream/unlock-method.enum.js';
import { validPin } from './pin-policy.js';
import { printableEntry, validReplacement } from './native-text.js';

declare const process: { env?: { NONA_BITWARDEN_TEST_DIR?: string; NONA_BITWARDEN_TEST_PROFILE_TRACE?: string } };

// Opt-in markers for the isolated GTK fixture. Do not pass user input, SDK
// errors, identifiers, key data or storage paths to the diagnostic stream.
function profileStep(step: 'profile-init' | 'profile-initialized' | 'profile-saved' | 'profile-failed') {
  if (typeof process !== 'undefined' && process.env?.NONA_BITWARDEN_TEST_DIR &&
      process.env?.NONA_BITWARDEN_TEST_PROFILE_TRACE === '1') console.log(step);
}

// Session-only SDK envelope. Never add it to Stored, Contents or user settings.
export interface SessionPin {
  alias: string;
  profileId: string;
  wrappedUserKey: EncString;
  envelope: EnrollPinResponse['pinProtectedUserKeyEnvelope'];
}

export type ProfileCredential =
  | { method: typeof UnlockMethod.MasterPassword; value: string }
  | { method: typeof UnlockMethod.Pin; value: string; access: SessionPin };

export class StalePin extends Error {}
export class RejectedPin extends Error {}

export interface VaultData {
  items: VaultItem[];
  folders: Folder[];
  prefs: Preferences;
}

interface Header {
  format: 1;
  id: string;
  kdf: Kdf;
  wrappedUserKey: EncString;
  wrappedPrivateKey: EncString;
}
interface Stored extends Header {
  localKeys: [string, LocalUserDataKeyState][];
  encrypted: string;
}
interface Contents {
  generatorHistory?: HistoryRecord[];
  id: string;
  alias: string;
  items: Cipher[];
  folders: SdkFolder[];
  prefs: Preferences;
}

// The SDK owns the format of the encrypted records. No decrypted views are
// stored here. Only wrapped local keys go outside the local sealed payload.
export class SdkRepository<T> implements Repository<T> {
  readonly records = new Map<string, T>();
  async get(id: string) { return this.records.get(id) ?? null; }
  async list() { return [...this.records.values()]; }
  async set(id: string, value: T) { this.records.set(id, value); }
  async setBulk(entries: [string, T][]) {
    for (const [id, value] of entries) this.records.set(id, value);
  }
  async remove(id: string) { this.records.delete(id); }
  async removeBulk(ids: string[]) { for (const id of ids) this.records.delete(id); }
  async removeAll() { this.records.clear(); }
}

function newHeader(email: string, password: string, kdf: Kdf): Header {
  const key = PureCrypto.make_user_key_aes256_cbc_hmac();
  try {
    const wrappedUserKey = PureCrypto.encrypt_user_key_with_master_password(key, password, email, kdf);
    // This isolated client creates a V1 account state for local interoperability.
    const privateKey = PureCrypto.make_public_key_encryption_private_key(PublicKeyEncryptionAlgorithm.RsaOaepSha1);
    try {
      const wrappedPrivateKey = PureCrypto.wrap_public_key_encryption_private_key(privateKey, key);
      return { format: 1, id: newId(), kdf,
        wrappedUserKey: wrappedUserKey as EncString, wrappedPrivateKey: wrappedPrivateKey as EncString };
    } finally { privateKey.fill(0); }
  } finally { key.fill(0); }
}

function checkedHeader(record: Stored, kdf: Kdf): Header {
  // Never run an arbitrary KDF supplied by an untrusted file. This format is
  // restricted to the precise SDK default used to create synthetic accounts.
  if (record.format !== 1 || typeof record.id !== 'string' || !/^[0-9a-f-]{36}$/.test(record.id) ||
      JSON.stringify(kdf) !== JSON.stringify(record.kdf) ||
      typeof record.wrappedUserKey !== 'string' || typeof record.wrappedPrivateKey !== 'string' ||
      !Array.isArray(record.localKeys) || !record.localKeys.length || typeof record.encrypted !== 'string') {
    throw Error('Unsupported profile format');
  }
  return { format: 1, id: record.id, kdf,
    wrappedUserKey: record.wrappedUserKey, wrappedPrivateKey: record.wrappedPrivateKey };
}

export class LocalProfile {
  private readonly settings = new ManagedSettingsClient();
  private readonly client = new PasswordManagerClient({}, undefined, this.settings);
  private readonly keys = new SdkRepository<LocalUserDataKeyState>();
  private header!: Header;
  private disposed = false;
  private constructor(readonly alias: string, private storage: ProfileStorage, private previous: string | null) {}

  static async open(storage: ProfileStorage, alias: string, credential: ProfileCredential, initial?: VaultData) {
    let profile: LocalProfile | undefined;
    try {
      if (!validAlias(alias) || !credential.value || (initial &&
          (credential.method !== UnlockMethod.MasterPassword || credential.value.length < 12))) throw Error('Invalid test profile');
      const previous = storage.read(alias);
      if (initial ? previous !== null : previous === null) throw Error('Unexpected profile state');
      profile = new LocalProfile(alias, storage, previous);
      const record: Stored | null = previous === null ? null : JSON.parse(previous);
      if (!record && !initial) throw Error('Missing profile');
      if (initial) profileStep('profile-init');
      await profile.initialize(credential, record);
      if (initial) profileStep('profile-initialized');
      const data = initial ?? await profile.read(record!.encrypted);
      assertItemsFit(data.items, data.folders);
      if (initial) {
        await profile.save(initial);
        profileStep('profile-saved');
      }
      return { profile, data };
    } catch (error) {
      if (initial) profileStep('profile-failed');
      profile?.dispose();
      throw error;
    }
  }

  private async initialize(credential: ProfileCredential, record: Stored | null) {
    const suite = this.client.crypto_cipher_suite();
    const email = this.alias + '@example.invalid';
    try {
      const kdf = suite.default_kdf_for_new_account();
      if (!suite.is_kdf_compliant(kdf)) throw Error('Invalid SDK profile defaults');
      this.header = record ? checkedHeader(record, kdf) : newHeader(email, credential.value, kdf);
    } finally { suite.free(); }
    if (credential.method === UnlockMethod.Pin && !this.accepts(credential.access)) throw new StalePin();
    if (record) await this.keys.setBulk(record.localKeys);
    const platform = this.client.platform();
    try {
      const state = platform.state();
      try {
        state.register_client_managed_repositories({
          local_user_data_key_state: this.keys,
          cipher: null, folder: null, organization: null, organization_shared_key: null, send: null, policy: null,
        });
      } finally { state.free(); }
    } finally { platform.free(); }
    const { id, kdf, wrappedUserKey, wrappedPrivateKey } = this.header;
    const crypto = this.client.crypto();
    try {
      await crypto.initialize_user_crypto({
        userId: id as unknown as UserId, email, kdfParams: kdf,
        accountCryptographicState: { V1: { private_key: wrappedPrivateKey } },
        method: credential.method === UnlockMethod.Pin
          ? { pinEnvelope: { pin: credential.value, pin_protected_user_key_envelope: credential.access.envelope } }
          : { masterPasswordUnlock: { password: credential.value,
              master_password_unlock: { kdf, salt: email, masterKeyWrappedUserKey: wrappedUserKey } } },
      });
    } catch (error) {
      if (credential.method === UnlockMethod.Pin && isEncryptionSettingsError(error) && error.variant === 'WrongPin') {
        throw new RejectedPin();
      }
      throw error;
    } finally { crypto.free(); }
  }

  accepts(access: SessionPin) {
    return !this.disposed && this.alias === access.alias && this.header.id === access.profileId &&
      this.header.wrappedUserKey === access.wrappedUserKey;
  }

  enrollPin(pin: string): SessionPin {
    if (this.disposed || !validPin(pin)) throw Error('Invalid PIN');
    const crypto = this.client.crypto();
    try {
      const { pinProtectedUserKeyEnvelope } = crypto.enroll_pin(pin);
      return { alias: this.alias, profileId: this.header.id, wrappedUserKey: this.header.wrappedUserKey,
        envelope: pinProtectedUserKeyEnvelope };
    } finally { crypto.free(); }
  }

  private contents(encrypted: string): Contents {
    const crypto = this.client.crypto();
    let content: Contents;
    try {
      content = JSON.parse(crypto.decrypt_with_local_user_data_key(encrypted));
    } finally { crypto.free(); }
    if (content.id !== this.header.id || content.alias !== this.alias) throw Error('Mismatched profile');
    return content;
  }

  readHistory() {
    if (this.disposed || !this.previous) throw Error('Profile closed');
    return restoreHistory(this.contents(JSON.parse(this.previous).encrypted).generatorHistory);
  }

  writeHistory(entries: HistoryRecord[]) {
    const previous = this.previous;
    if (this.disposed || !previous) throw Error('Profile closed');
    const record: Stored = JSON.parse(previous);
    const content = this.contents(record.encrypted);
    content.generatorHistory = entries;
    const crypto = this.client.crypto();
    try {
      record.encrypted = crypto.encrypt_with_local_user_data_key(JSON.stringify(content));
      record.localKeys = [...this.keys.records];
    } finally { crypto.free(); }
    const serialized = JSON.stringify(record);
    this.storage.write(this.alias, previous, serialized);
    this.previous = serialized;
  }

  verifyPassword(password: string) {
    if (this.disposed || !password) throw Error('Unavailable profile');
    const { wrappedUserKey, kdf } = this.header;
    // Local reprompt is a UI confirmation. The active client already has the
    // unlocked vault. Verify against its authenticated wrapped key and discard.
    const key = PureCrypto.decrypt_user_key_with_master_password(
      wrappedUserKey, password, this.alias + '@example.invalid', kdf);
    key.fill(0);
  }

  changePassword(current: string, next: string) {
    const previous = this.previous;
    if (this.disposed || !previous || !current || !printableEntry(current) ||
        current === next || !validReplacement(next)) throw Error('Invalid local password change');
    const { wrappedUserKey, kdf } = this.header;
    const email = this.alias + '@example.invalid';
    // Desktop's ordinary change-password dialog preserves the user key.
    // Authenticate and rewrap it with the SDK. Leave the sealed data intact.
    const key = PureCrypto.decrypt_user_key_with_master_password(wrappedUserKey, current, email, kdf);
    let replacement: EncString;
    try { replacement = PureCrypto.encrypt_user_key_with_master_password(key, next, email, kdf) as EncString; }
    finally { key.fill(0); }
    const record: Stored = JSON.parse(previous);
    if (record.id !== this.header.id || record.wrappedUserKey !== wrappedUserKey) throw Error('Stale profile');
    const serialized = JSON.stringify({ ...record, wrappedUserKey: replacement });
    this.storage.write(this.alias, previous, serialized);
    this.header = { ...this.header, wrappedUserKey: replacement };
    this.previous = serialized;
  }

  async exportEncrypted(password: string, allowPartial = false) {
    if (!this.previous || this.disposed || password.length < 12) throw Error('Unavailable export');
    const data = this.contents(JSON.parse(this.previous).encrypted);
    return exportPersonal(this.client, data.folders, data.items, password, allowPartial);
  }

  private async read(encrypted: string): Promise<VaultData> {
    const content = this.contents(encrypted);
    const vault = this.client.vault();
    const ciphers = vault.ciphers();
    const folders = vault.folders();
    try {
      const items: VaultItem[] = [];
      for (const item of content.items) items.push(fromCipherView(await ciphers.decrypt(item)));
      return {
        items, prefs: content.prefs,
        folders: folders.decrypt_list(content.folders).map(folder => {
          if (!folder.id) throw Error('Missing folder ID');
          return { id: String(folder.id), name: folder.name, revisionDate: folder.revisionDate };
        }),
      };
    } finally { folders.free(); ciphers.free(); vault.free(); }
  }

  async save(data: VaultData) {
    if (this.disposed) throw Error('Profile closed');
    assertItemsFit(data.items, data.folders);
    const vault = this.client.vault();
    const ciphers = vault.ciphers();
    const folders = vault.folders();
    const crypto = this.client.crypto();
    try {
      const encrypted = await ciphers.encrypt_list(data.items.map(item => toCipherView(item)));
      if (encrypted.length !== data.items.length || encrypted.some(row => String(row.encryptedFor) !== this.header.id)) {
        throw Error('Incomplete or mismatched SDK response');
      }
      const contents: Contents = {
        generatorHistory: this.previous ? this.contents(JSON.parse(this.previous).encrypted).generatorHistory : undefined,
        id: this.header.id, alias: this.alias, items: encrypted.map(row => row.cipher), prefs: data.prefs,
        folders: data.folders.map(folder => folders.encrypt({
          id: folder.id as unknown as FolderId, name: folder.name,
          revisionDate: folder.revisionDate ?? new Date().toISOString(),
        })),
      };
      const next: Stored = { ...this.header, localKeys: [...this.keys.records],
        encrypted: crypto.encrypt_with_local_user_data_key(JSON.stringify(contents)) };
      if (!next.localKeys.length) throw Error('Missing wrapped local key');
      const serialized = JSON.stringify(next);
      this.storage.write(this.alias, this.previous, serialized);
      this.previous = serialized;
    } finally { crypto.free(); folders.free(); ciphers.free(); vault.free(); }
  }

  async lock() {
    if (this.disposed) return;
    const unlock = this.client.unlock();
    try { await unlock.lock(); } finally { unlock.free(); this.dispose(); }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.keys.records.clear();
    this.previous = null;
    try { this.client.free(); } finally { this.settings.free(); }
  }
}
