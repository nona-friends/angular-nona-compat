import {
  ManagedSettingsClient, PasswordManagerClient, PublicKeyEncryptionAlgorithm, PureCrypto,
  type Cipher, type EncString, type Folder as SdkFolder, type FolderId, type Kdf,
  type LocalUserDataKeyState, type Repository, type UserId,
} from '@bitwarden/sdk-internal';
import { fromCipherView, toCipherView } from './cipher-map.js';
import type { Folder, VaultItem } from './model.js';
import { newId } from './sdk.js';
import type { Preferences } from './settings.js';
import { type ProfileStorage, validAlias } from './storage.js';
import { canExport, verifyContents } from './protected-export.js';
import { assertItemsFit } from './ui-limits.js';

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

  static async open(storage: ProfileStorage, alias: string, password: string, initial?: VaultData) {
    if (!validAlias(alias) || !password || (initial && password.length < 12)) throw Error('Invalid test profile');
    const previous = storage.read(alias);
    if (initial ? previous !== null : previous === null) throw Error('Unexpected profile state');
    const profile = new LocalProfile(alias, storage, previous);
    try {
      const record: Stored | null = previous === null ? null : JSON.parse(previous);
      if (!record && !initial) throw Error('Missing profile');
      await profile.initialize(password, record);
      const data = initial ?? await profile.read(record!.encrypted);
      assertItemsFit(data.items, data.folders);
      if (initial) await profile.save(initial);
      return { profile, data };
    } catch (error) {
      profile.dispose();
      throw error;
    }
  }

  private async initialize(password: string, record: Stored | null) {
    const suite = this.client.crypto_cipher_suite();
    const email = this.alias + '@example.invalid';
    try {
      const kdf = suite.default_kdf_for_new_account();
      if (!suite.is_kdf_compliant(kdf)) throw Error('Invalid SDK profile defaults');
      this.header = record ? checkedHeader(record, kdf) : newHeader(email, password, kdf);
    } finally { suite.free(); }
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
        method: { masterPasswordUnlock: { password,
          master_password_unlock: { kdf, salt: email, masterKeyWrappedUserKey: wrappedUserKey } } },
      });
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

  verifyPassword(password: string) {
    if (this.disposed || !password) throw Error('Unavailable profile');
    const { wrappedUserKey, kdf } = this.header;
    // Local reprompt is a UI confirmation. The active client already has the
    // unlocked vault. Verify against its authenticated wrapped key and discard.
    const key = PureCrypto.decrypt_user_key_with_master_password(
      wrappedUserKey, password, this.alias + '@example.invalid', kdf);
    key.fill(0);
  }

  async exportEncrypted(password: string, allowPartial = false) {
    if (!this.previous || this.disposed || password.length < 12) throw Error('Unavailable export');
    const data = this.contents(JSON.parse(this.previous).encrypted);
    const active = data.items.filter(item => !item.deletedDate);
    const eligible = active.filter(item => canExport(item.type));
    if (!eligible.length || (!allowPartial && eligible.length !== active.length)) {
      throw Error('Confirm excluded item types before exporting');
    }
    const exporter = this.client.exporters();
    try {
      const json = await exporter.export_vault(data.folders, eligible, { EncryptedJson: { password } });
      // A successful SDK call can omit an unconvertible item. Check the
      // encrypted output itself before creating any file.
      verifyContents(json, password, eligible, data.folders);
      return json;
    } finally { exporter.free(); }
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
