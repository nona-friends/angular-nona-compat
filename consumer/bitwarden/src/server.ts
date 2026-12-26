import {
  ManagedSettingsClient, PasswordManagerClient, PureCrypto, type Cipher, type CipherId,
  type CipherView, type CipherViewType, type Folder as SdkFolder, type FolderId,
  type LocalUserDataKeyState, type MasterPasswordUnlockData, type Send, type SendId,
  type SendView, type UserId,
} from '@bitwarden/sdk-internal';
import { cancelRequests, deleteFolder, readAccount, testOrigin } from '@bitwarden/sdk-internal/nona-http.js';
import { toCipherView, fromCipherView } from './cipher-map.js';
import type { Folder, VaultItem } from './model.js';
import { SdkRepository, type VaultData } from './profile.js';
import { checkAccountKeys, parseSync, type AccountV2 } from './remote-data.js';
import { newId } from './sdk.js';
import type { Submission } from './send.js';
import type { Preferences } from './settings.js';
import { validAlias } from './storage.js';
import { assertItemsFit, assertSendsFit } from './ui-limits.js';

export interface ServerData extends VaultData { sends: SendView[] }

function payload(view: CipherView): CipherViewType {
  if (view.login) return { login: view.login };
  if (view.secureNote) return { secureNote: view.secureNote };
  if (view.card) return { card: view.card };
  if (view.identity) return { identity: view.identity };
  if (view.sshKey) return { sshKey: view.sshKey };
  if (view.bankAccount) return { bankAccount: view.bankAccount };
  if (view.driversLicense) return { driversLicense: view.driversLicense };
  if (view.passport) return { passport: view.passport };
  throw Error('Missing item payload');
}

function changes<T extends {id: string}>(previous: T[], next: T[]) {
  const before = new Map(previous.map(row => [row.id, row]));
  const after = new Map(next.map(row => [row.id, row]));
  if (after.size !== next.length) throw Error('Duplicate item');
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter(id => before.get(id) !== after.get(id))
    .map(id => ({ id, before: before.get(id), after: after.get(id) }));
}

function replace<T extends {id?: unknown}>(repository: SdkRepository<T>, rows: T[]) {
  repository.records.clear();
  for (const row of rows) repository.records.set(String(row.id), row);
}

// Opt-in synthetic server session. No cache on disk, background login, public
// server selection, device secrets or refresh tokens. Lock requires a new login.
export class ServerAccount {
  private readonly settings = new ManagedSettingsClient();
  private readonly client: PasswordManagerClient;
  private readonly device = {
    deviceType: 'LinuxDesktop' as const, deviceIdentifier: newId(),
    deviceName: 'Isolated desktop fixture', devicePushToken: undefined,
  };
  private readonly ciphers = new SdkRepository<Cipher>();
  private readonly folders = new SdkRepository<SdkFolder>();
  private readonly sends = new SdkRepository<Send>();
  private readonly keys = new SdkRepository<LocalUserDataKeyState>();
  private readonly email: string;
  private accountId = '';
  private token = '';
  private expires = 0;
  private unlockData?: MasterPasswordUnlockData;
  private account?: AccountV2;
  private cancelled = false;
  private disposed = false;
  private needsSync = false;

  private constructor(readonly alias: string, private readonly origin: string) {
    this.email = alias + '@example.invalid';
    this.client = new PasswordManagerClient({ get_access_token: async () => this.access() }, {
      identityUrl: origin + '/identity', apiUrl: origin + '/api',
      deviceType: this.device.deviceType, deviceIdentifier: this.device.deviceIdentifier,
      userAgent: 'Synthetic desktop fixture', bitwardenClientVersion: '2026.12.0',
    }, this.settings);
  }

  static async connect(alias: string, password: string, create: boolean, prefs: Preferences,
                       signal: AbortSignal) {
    const origin = testOrigin();
    if (!origin || signal.aborted || !validAlias(alias) || !password || (create && password.length < 12)) {
      throw Error('Invalid test account');
    }
    const profile = new ServerAccount(alias, origin);
    const stop = () => profile.cancel();
    signal.addEventListener('abort', stop, { once: true });
    try {
      await profile.authenticate(password, create);
      const data = await profile.sync(prefs);
      return { profile, data };
    } catch (error) {
      profile.dispose();
      throw error;
    } finally { signal.removeEventListener('abort', stop); }
  }

  private active() {
    if (this.cancelled || this.disposed) throw Error('Closed test session');
  }

  private access() {
    this.active();
    if (!this.token || this.expires <= Date.now()) throw Error('Sign-in required');
    return this.token;
  }

  private async authenticate(password: string, create: boolean) {
    const platform = this.client.platform();
    try {
      const state = platform.state();
      try {
        state.register_client_managed_repositories({
          cipher: this.ciphers, folder: this.folders, send: this.sends, local_user_data_key_state: this.keys,
          organization: null, organization_shared_key: null, policy: null,
        });
      } finally { state.free(); }
    } finally { platform.free(); }
    const suite = this.client.crypto_cipher_suite();
    const auth = this.client.auth();
    const login = auth.login();
    const email = this.email;
    try {
      const kdf = suite.default_kdf_for_new_account();
      if (!suite.is_kdf_compliant(kdf)) throw Error('Unsupported SDK defaults');
      if (create) {
        const registration = auth.registration();
        try {
          await registration.post_keys_for_user_password_registration({
            email, salt: email, master_password: password, master_password_hint: undefined,
            email_verification_token: undefined, sales_assisted_token: undefined, organization_user_id: undefined,
            org_invite_token: undefined, org_sponsored_free_family_plan_token: undefined,
            accept_emergency_access_invite_token: undefined, accept_emergency_access_id: undefined,
            provider_invite_token: undefined, provider_user_id: undefined, open_org_invite: undefined,
          });
        } finally { registration.free(); }
        this.active();
      }
      const preloginResponse = await login.get_password_prelogin(email);
      this.active();
      if (preloginResponse.salt !== email || JSON.stringify(preloginResponse.kdf) !== JSON.stringify(kdf)) {
        throw Error('Unexpected prelogin parameters');
      }
      const { Authenticated: session } = await login.login_via_password({
        loginRequest: { clientId: 'desktop', device: this.device }, email, password, preloginResponse,
      });
      this.active();
      const unlock = session.userDecryptionOptions.masterPasswordUnlock;
      const state = session.wrappedAccountCryptoState;
      if (!session.accessToken || session.tokenType.toLowerCase() !== 'bearer' ||
          !Number.isSafeInteger(session.expiresIn) || session.expiresIn <= 0 || session.expiresIn > 3600 ||
          session.forcePasswordReset || session.apiUseKeyConnector || session.userDecryptionOptions.keyConnectorOption ||
          !state || !('V2' in state) || !unlock || unlock.salt !== email ||
          JSON.stringify(unlock.kdf) !== JSON.stringify(kdf)) throw Error('Unsupported session');
      this.token = session.accessToken;
      this.expires = Date.now() + 1000 * session.expiresIn;
      const account = await readAccount(this.origin, 'accounts/profile', this.access());
      this.active();
      if (!account || typeof account !== 'object' || !('id' in account) || typeof account.id !== 'string' ||
          !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(account.id) ||
          !('email' in account) || account.email !== email || !('accountKeys' in account)) throw Error('Unexpected profile');
      checkAccountKeys(account.accountKeys, state.V2);
      this.accountId = account.id;
      const crypto = this.client.crypto();
      try {
        await crypto.initialize_user_crypto({
          userId: account.id as unknown as UserId, email, kdfParams: kdf,
          accountCryptographicState: state, method: { masterPasswordUnlock: { password, master_password_unlock: unlock } },
        });
        this.active();
        this.unlockData = unlock;
        this.account = state.V2;
      } finally { crypto.free(); }
    } finally { login.free(); auth.free(); suite.free(); }
  }

  verifyPassword(password: string) {
    this.access();
    const data = this.unlockData;
    if (!password || !data) throw Error('Unavailable test session');
    PureCrypto.decrypt_user_key_with_master_password(data.masterKeyWrappedUserKey, password, data.salt, data.kdf).fill(0);
  }

  async sync(prefs: Preferences): Promise<ServerData> {
    const response = await readAccount(this.origin, 'sync?excludeDomains=true', this.access());
    this.active();
    if (!this.account) throw Error('Missing account state');
    const rows = parseSync(response, this.accountId, this.email, this.account);
    const vault = this.client.vault();
    const ciphers = vault.ciphers();
    const folders = vault.folders();
    const sends = this.client.sends();
    try {
      const items: VaultItem[] = [];
      for (const row of rows.ciphers) {
        const view = await ciphers.decrypt(row);
        this.active();
        const item = fromCipherView(view);
        if (item.id !== String(row.id)) throw Error('Mismatched item');
        items.push(item);
      }
      const names = rows.folders.map(row => {
        const view = folders.decrypt(row);
        if (!view.id || view.id !== row.id || !view.name) throw Error('Invalid folder');
        return { id: String(view.id), name: view.name, revisionDate: view.revisionDate };
      });
      const views = rows.sends.map(row => {
        const view = sends.decrypt_send(row);
        if (!view.id || view.id !== row.id || !view.text?.text || !view.name) throw Error('Invalid Send');
        return { ...view, key: undefined, accessId: undefined, newPassword: undefined };
      });
      this.access();
      assertItemsFit(items, names);
      assertSendsFit(views);
      // Commit all three tables together after validating every decrypted view.
      replace(this.ciphers, rows.ciphers);
      replace(this.folders, rows.folders);
      replace(this.sends, rows.sends);
      this.needsSync = false;
      return { items, folders: names, sends: views, prefs };
    } finally { sends.free(); folders.free(); ciphers.free(); vault.free(); }
  }

  private async write(operation: () => Promise<void>, prefs: Preferences) {
    this.access();
    if (this.needsSync) throw Error('Sync required before retry');
    // A lost reply can mean the server already committed. Never replay a write
    // until a fresh complete snapshot has been installed.
    this.needsSync = true;
    await operation();
    return this.sync(prefs);
  }

  async save(previous: VaultData, next: VaultData) {
    const folders = changes(previous.folders, next.folders);
    const items = changes(previous.items, next.items);
    if (!folders.length && !items.length) return undefined;
    return this.write(async () => {
      if (folders.length === 1) {
        const { id, before, after } = folders[0];
        if (!after) {
          if (items.some(item => item.before?.folderId !== id || item.after?.folderId !== null)) {
            throw Error('Unexpected folder update');
          }
          await deleteFolder(this.origin, id, this.access());
        } else {
          if (items.length) throw Error('Unexpected item update');
          await this.putFolder(after, !!before);
        }
      } else if (!folders.length && items.length === 1) {
        await this.putItem(items[0]);
      } else throw Error('Single changes only');
    }, next.prefs);
  }

  private async putFolder(row: Folder, existing: boolean) {
    const vault = this.client.vault();
    const folders = vault.folders();
    try {
      if (existing) await folders.edit(row.id as unknown as FolderId, { name: row.name });
      else await folders.create({ name: row.name });
    } finally { folders.free(); vault.free(); }
  }

  private async putItem({id, before, after}: {id: string; before?: VaultItem; after?: VaultItem}) {
    const vault = this.client.vault();
    const ciphers = vault.ciphers();
    const cipherId = id as unknown as CipherId;
    try {
      if (!after) {
        if (!before?.deleted) throw Error('Delete from Trash only');
        await ciphers.delete(cipherId);
      } else if (before && before.deleted !== after.deleted) {
        if (after.deleted) await ciphers.soft_delete(cipherId);
        else await ciphers.restore(cipherId);
      } else {
        const view = toCipherView(after);
        const common = {
          name: view.name, notes: view.notes, type: payload(view), organizationId: undefined,
          folderId: view.folderId, favorite: view.favorite, fields: view.fields ?? [],
          reprompt: view.reprompt, archivedDate: view.archivedDate,
        };
        if (before) {
          if (!before.revisionDate) throw Error('Missing original revision');
          await ciphers.edit({ ...common, id: cipherId, key: view.key, attachments: [],
            revisionDate: before.revisionDate });
        } else await ciphers.create({ ...common, collectionIds: [] });
      }
    } finally { ciphers.free(); vault.free(); }
  }

  send(change: Submission | { remove: SendId }, prefs: Preferences) {
    return this.write(async () => {
      const sends = this.client.sends();
      try {
        if ('remove' in change) await sends.delete(change.remove);
        else if (change.id !== undefined) await sends.edit(change.id, change.request);
        else await sends.create(change.request);
      } finally { sends.free(); }
    }, prefs);
  }

  cancel() {
    this.cancelled = true;
    this.token = '';
    this.unlockData = undefined;
    this.account = undefined;
    cancelRequests();
  }

  async lock() {
    if (this.disposed) return;
    const unlock = this.client.unlock();
    try { await unlock.lock(); } finally { unlock.free(); this.dispose(); }
  }

  dispose() {
    if (this.disposed) return;
    this.cancel();
    this.disposed = true;
    for (const repo of [this.ciphers, this.folders, this.sends, this.keys]) repo.records.clear();
    try { this.client.free(); } finally { this.settings.free(); }
  }
}
