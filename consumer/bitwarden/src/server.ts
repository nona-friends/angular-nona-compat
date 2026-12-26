import {
  ManagedSettingsClient, PasswordManagerClient, PureCrypto, type Cipher, type CipherId,
  type CipherView, type CipherViewType, type Folder as SdkFolder, type FolderId,
  type LocalUserDataKeyState, type MasterPasswordUnlockData, type Send, type SendId,
  type SendView, type UserId,
  type OrganizationId, type UnsignedSharedKey, type Collection, type CollectionId, PolicyType,
} from '@bitwarden/sdk-internal';
import { cancelRequests, deleteFolder, deviceRequest, passwordLogin, readAccount, testOrigin } from '@bitwarden/sdk-internal/nona-http.js';
import { deviceHistory, type DeviceDisplayData } from './device-data.js';
import { loginFields, type PromptCode } from './two-factor.js';
import { toCipherView, fromCipherView } from './cipher-map.js';
import type { Folder, VaultItem } from './model.js';
import { SdkRepository, type VaultData } from './profile.js';
import { checkAccountKeys, parseSync, type AccountV2 } from './remote-data.js';
import { newId } from './sdk.js';
import type { Submission } from './send.js';
import { prepareServerImport, type ImportBatch, type ImportTarget } from './server-import.js';
import { exportPersonal } from './protected-export.js';
import { composeSendLink } from './send-link.js';
import type { Preferences } from './settings.js';
import { validAlias } from './storage.js';
import { registrationHint } from './auth-help.js';
import type { RegistrationTicket } from './registration.js';
import { assertItemsFit, assertSendsFit } from './ui-limits.js';
import { changeCollection, checkAssignment, openCollections,
  type Team, type SharedFolder, type Assignment, type SharedCommand } from './sharing.js';

export class RegisteredWithoutSession extends Error {}

export interface ServerData extends VaultData {
  sends: SendView[];
  teams: Team[];
  collections: SharedFolder[];
}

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

// List actions stamp the revision and state dates before save(). Compare
// every other field, including key material and any future content fields.
function personalContent(item: VaultItem) {
  const { favorite, archived, deleted, archivedDate, deletedDate, revisionDate, folderId, ...content } = item;
  return JSON.stringify(content);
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
  // A decrypted view belongs to exactly one snapshot. The SDK can render
  // the same revision with a different number of fractional digits.
  private sources = new WeakMap<VaultItem, Cipher>();
  private readonly folders = new SdkRepository<SdkFolder>();
  private readonly sends = new SdkRepository<Send>();
  private readonly keys = new SdkRepository<LocalUserDataKeyState>();
  private readonly email: string;
  private accountId = '';
  private token = '';
  private expires = 0;
  private registrationAccepted = false;
  private unlockData?: MasterPasswordUnlockData;
  private account?: AccountV2;
  private cancelled = false;
  private disposed = false;
  private needsSync = false;
  private snapshotRevision = 0;
  private revoked = false;
  private teams: Team[] = [];
  private collections: SharedFolder[] = [];
  private collectionRows = new Map<string, Collection>();
  private organizationKeys = new Map<OrganizationId, UnsignedSharedKey>();
  private invalidMembership = false;
  get sessionRemaining() { return Math.max(0, this.expires - Date.now()); }
  get mustLock() { return this.revoked || this.invalidMembership || this.sessionRemaining === 0; }
  get canCopy() { return !this.cancelled && !this.disposed && !this.mustLock && !this.needsSync; }

  private constructor(readonly alias: string, private readonly origin: string) {
    this.email = alias + '@example.invalid';
    this.client = new PasswordManagerClient({ get_access_token: async () => this.access() }, {
      identityUrl: origin + '/identity', apiUrl: origin + '/api',
      deviceType: this.device.deviceType, deviceIdentifier: this.device.deviceIdentifier,
      userAgent: 'Synthetic desktop fixture', bitwardenClientVersion: '2026.12.0',
    }, this.settings);
  }

  static async connect(alias: string, password: string, prefs: Preferences, signal: AbortSignal,
                       ticket?: RegistrationTicket, includeHint = false, prompt?: PromptCode) {
    const origin = testOrigin();
    if (!origin || signal.aborted || !validAlias(alias) || !password ||
        (ticket && (ticket.alias !== alias || ticket.origin !== origin || ticket.expiresAt <= Date.now() ||
          password.length < 12 || (includeHint && password === registrationHint)))) {
      throw Error('Invalid test account');
    }
    const profile = new ServerAccount(alias, origin);
    const stop = () => profile.cancel();
    signal.addEventListener('abort', stop, { once: true });
    try {
      await profile.authenticate(password, ticket, includeHint, signal, prompt);
      const data = await profile.sync(prefs);
      return { profile, data };
    } catch (error) {
      profile.dispose();
      if (profile.registrationAccepted) throw new RegisteredWithoutSession();
      throw error;
    } finally { signal.removeEventListener('abort', stop); }
  }

  private active() {
    if (this.cancelled || this.disposed) throw Error('Closed test session');
  }

  private access() {
    this.active();
    if (this.revoked || !this.token || this.expires <= Date.now()) throw Error('Sign-in required');
    return this.token;
  }

  private async authenticate(password: string, ticket: RegistrationTicket | undefined, includeHint: boolean,
                             signal: AbortSignal, prompt?: PromptCode) {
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
      if (ticket) {
        const registration = auth.registration();
        try {
          await registration.post_keys_for_user_password_registration({
            email, salt: email, master_password: password,
            master_password_hint: includeHint ? registrationHint : undefined,
            email_verification_token: ticket.token, sales_assisted_token: undefined, organization_user_id: undefined,
            org_invite_token: undefined, org_sponsored_free_family_plan_token: undefined,
            accept_emergency_access_invite_token: undefined, accept_emergency_access_id: undefined,
            provider_invite_token: undefined, provider_user_id: undefined, open_org_invite: undefined,
          });
          this.registrationAccepted = true;
        } finally { registration.free(); }
        this.active();
      }
      const preloginResponse = await login.get_password_prelogin(email);
      this.active();
      if (preloginResponse.salt !== email || JSON.stringify(preloginResponse.kdf) !== JSON.stringify(kdf)) {
        throw Error('Unexpected prelogin parameters');
      }
      const { Authenticated: session } = await passwordLogin(this.origin, this.device.deviceIdentifier, signal,
        (payload, resend) => { this.active(); return loginFields(payload, prompt, resend); },
        () => login.login_via_password({
          loginRequest: { clientId: 'desktop', device: this.device }, email, password, preloginResponse,
        }));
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

  private readFailure(error: unknown) {
    if (typeof error === 'object' && error && 'status' in error &&
        (error.status === 401 || error.status === 403)) this.revoked = true;
    if (this.organizationKeys.size) this.invalidMembership = true;
  }

  async devices(label: (key: string) => string, remove?: DeviceDisplayData) {
    const identifier = this.device.deviceIdentifier;
    try {
      if (remove) {
        if (remove.isCurrentDevice || remove.identifier === identifier) throw Error('Cannot remove this session');
        await deviceRequest(this.origin, this.access(), 'deactivate', remove.id);
      }
      const list = await deviceRequest(this.origin, this.access(), 'list');
      const current = await deviceRequest(this.origin, this.access(), 'current', identifier);
      this.access();
      const rows = deviceHistory(list, current, this.accountId, identifier, label);
      if (remove && rows.some(row => row.id === remove.id || row.identifier === remove.identifier)) {
        throw Error('Device removal not confirmed');
      }
      return rows;
    } catch (error) {
      // Device metadata is independent of the vault snapshot and its membership keys.
      if (typeof error === 'object' && error && 'status' in error &&
          (error.status === 401 || error.status === 403)) this.revoked = true;
      throw error;
    }
  }

  private async revision() {
    const revision = await readAccount(this.origin, 'accounts/revision-date', this.access());
    this.access();
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision === 0 || revision > 8640000000000000) {
      throw Error('Invalid account revision');
    }
    if (revision < 0) { this.revoked = true; throw Error('Account no longer available'); }
    return revision;
  }

  async needsRefresh() {
    if (this.needsSync || !this.snapshotRevision) return true;
    try {
      const revision = await this.revision();
      return revision !== this.snapshotRevision || this.needsSync;
    } catch (error) {
      this.readFailure(error);
      throw error;
    }
  }

  async sync(prefs: Preferences): Promise<ServerData> {
    try {
      // Sample the server before fetching the snapshot. A concurrent write
      // can cause one extra refresh, but cannot be hidden by clock skew.
      const revision = await this.revision();
      const data = await this.loadSnapshot(prefs);
      this.active();
      this.snapshotRevision = revision;
      return data;
    }
    catch (error) {
      // A failed refresh may mean access was revoked. Never keep a stale
      // shared vault open or retry against half-initialized organization keys.
      this.readFailure(error);
      throw error;
    }
  }

  private async loadSnapshot(prefs: Preferences): Promise<ServerData> {
    const response = await readAccount(this.origin, 'sync?excludeDomains=true', this.access());
    this.active();
    if (!this.account) throw Error('Missing account state');
    const rows = parseSync(response, this.accountId, this.email, this.account);
    if (rows.organizationKeys.size) this.invalidMembership = true;
    const member = rows.teams.find(team => team.myItemsId);
    const previousMember = this.teams.find(team => team.myItemsId);
    if (previousMember && (previousMember.id !== member?.id || previousMember.memberId !== member.memberId ||
        previousMember.myItemsId !== member.myItemsId)) throw Error('Managed membership changed');
    if (member) {
      const policies = this.client.policies();
      try {
        const enforced = policies.filter_by_type(rows.policies, rows.contexts, PolicyType.OrganizationDataOwnership);
        if (enforced.length !== 1 || String(enforced[0].organizationId) !== member.id) {
          throw Error('Ownership policy not enforced');
        }
      } finally { policies.free(); }
    }
    const collections = await openCollections(this.client, this.organizationKeys, rows.organizationKeys, rows.collections);
    this.active();
    const vault = this.client.vault();
    const ciphers = vault.ciphers();
    const folders = vault.folders();
    const sends = this.client.sends();
    try {
      const items: VaultItem[] = [];
      for (const row of rows.ciphers) {
        const view = await ciphers.decrypt(row);
        this.active();
        const item = fromCipherView(view, row.organizationId ? String(row.organizationId) : undefined);
        if (item.id !== String(row.id)) throw Error('Mismatched item');
        if (item.organizationId) {
          const ids = item.collectionIds ?? [];
          checkAssignment(collections, item.organizationId, ids, rows.teams);
          if (ids.length !== row.collectionIds.length || !row.collectionIds.every(id => ids.includes(String(id)))) {
            throw Error('Mismatched collection membership');
          }
        }
        this.sources.set(item, row);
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
      // Publish the memberships and all tables together after validating every decrypted view.
      replace(this.ciphers, rows.ciphers);
      replace(this.folders, rows.folders);
      replace(this.sends, rows.sends);
      this.teams = rows.teams;
      this.collections = collections;
      this.collectionRows = new Map(rows.collections.map(row => [String(row.id), row] as const));
      this.organizationKeys = rows.organizationKeys;
      this.invalidMembership = false;
      this.needsSync = false;
      return { items, folders: names, sends: views, teams: this.teams, collections, prefs };
    } finally { sends.free(); folders.free(); ciphers.free(); vault.free(); }
  }

  private async write(operation: () => Promise<void>, prefs: Preferences) {
    try {
      this.access();
      if (this.needsSync) throw Error('Sync required before retry');
      // A lost reply can mean the server already committed. Never replay a write
      // until a fresh complete snapshot has been installed.
      this.needsSync = true;
      await operation();
    } catch (error) {
      // SDK write errors can precede any refresh and hide a permissions change.
      if (this.organizationKeys.size) this.invalidMembership = true;
      throw error;
    }
    return this.sync(prefs);
  }

  async exportEncrypted(password: string, allowPartial = false) {
    this.access();
    if (this.needsSync) throw Error('Sync before exporting');
    const json = await exportPersonal(this.client, [...this.folders.records.values()],
      [...this.ciphers.records.values()], password, allowPartial);
    this.access();
    return json;
  }

  async importBatch(batch: ImportBatch, target: ImportTarget, prefs: Preferences) {
    this.access();
    if (this.needsSync) throw Error('Sync required before retry');
    const plan = await prepareServerImport(this.client, this.accountId, batch, target,
      this.folders.records, this.collectionRows, this.teams);
    const data = await this.write(() => plan.send(this.origin, () => this.access()), prefs);
    try { plan.verify(this.ciphers.records.values(), this.folders.records); }
    catch (error) { this.invalidMembership = true; throw error; }
    return data;
  }

  async save(previous: VaultData, next: VaultData) {
    const folders = changes(previous.folders, next.folders);
    const items = changes(previous.items, next.items);
    if (!folders.length && !items.length) return undefined;
    if (this.teams.some(team => team.myItemsId)) {
      for (const { before, after } of items) {
        if (!after || after.organizationId) continue;
        // Existing personal items retain list actions. The edit form and
        // creation require a permitted organization destination.
        const removingFolder = folders.length === 1 && !folders[0].after && folders[0].id === before?.folderId;
        if (!before || !this.sources.has(before) || this.sources.get(before) !== this.ciphers.records.get(before.id) ||
            after.folderId !== (removingFolder ? null : before.folderId) ||
            personalContent(before) !== personalContent(after)) throw Error('Choose an organization before editing');
      }
    }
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
    if (before && after && (before.organizationId !== after.organizationId ||
        JSON.stringify(before.collectionIds) !== JSON.stringify(after.collectionIds))) {
      throw Error('Use the dedicated ownership or collection operation');
    }
    if (after?.organizationId) {
      checkAssignment(this.collections, after.organizationId, after.collectionIds ?? [], this.teams);
      if (after.archived) throw Error('Organization archive unsupported');
    }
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
        const view = toCipherView(after, after.organizationId);
        const common = {
          name: view.name, notes: view.notes, type: payload(view), organizationId: view.organizationId,
          folderId: view.folderId, favorite: view.favorite, fields: view.fields ?? [],
          reprompt: view.reprompt, archivedDate: view.archivedDate,
        };
        if (before) {
          if (!before.revisionDate) throw Error('Missing original revision');
          await ciphers.edit({ ...common, id: cipherId, key: view.key, attachments: [],
            revisionDate: before.revisionDate });
        } else await ciphers.create({ ...common, collectionIds: view.collectionIds });
      }
    } finally { ciphers.free(); vault.free(); }
  }

  async manage(command: SharedCommand, prefs: Preferences) {
    if ('remove' in command && [...this.ciphers.records.values()].some(row =>
        row.collectionIds.some(id => String(id) === command.remove))) throw Error('Shared folder in use');
    if ('joinManaged' in command && (this.teams.length >= 3 || this.teams.some(team => team.myItemsId))) {
      throw Error('Cannot join another managed team');
    }
    const owner = 'organizationId' in command ? command.organizationId :
      'remove' in command ? this.collections.find(row => row.id === command.remove)?.organizationId : undefined;
    if (owner && this.teams.some(team => team.id === owner && team.myItemsId)) {
      throw Error('Cannot administer member collections');
    }
    let joining: string | undefined;
    const data = await this.write(async () => {
      if ('joinManaged' in command) this.invalidMembership = true;
      joining = await changeCollection(this.client, this.origin, () => this.access(),
        this.teams, this.collections, command, this.organizationKeys);
    }, prefs);
    if ('joinManaged' in command && !data.teams.some(team => team.id === joining && team.myItemsId)) {
      this.invalidMembership = true;
      throw Error('Missing managed membership');
    }
    return data;
  }

  assign(item: VaultItem, destination: Assignment, prefs: Preferences) {
    checkAssignment(this.collections, destination.organizationId, destination.collectionIds, this.teams);
    const row = this.ciphers.records.get(item.id);
    if (!row?.id || row.deletedDate || row.archivedDate || this.sources.get(item) !== row ||
        (row.organizationId ? String(row.organizationId) : undefined) !== item.organizationId ||
        (row.organizationId && String(row.organizationId) !== destination.organizationId)) {
      throw Error('Stale or unsupported assignment');
    }
    const id = row.id;
    const mine = this.teams.find(team => team.id === destination.organizationId)?.myItemsId;
    if (row.organizationId && mine && destination.collectionIds.includes(mine) &&
        !row.collectionIds.some(id => String(id) === mine)) throw Error('Cannot reassign to My items');
    const ids = destination.collectionIds.slice() as unknown as CollectionId[];
    return this.write(async () => {
      const vault = this.client.vault();
      const ciphers = vault.ciphers();
      try {
        if (row.organizationId) {
          await ciphers.update_collection(id, ids);
        } else {
          const original = await ciphers.decrypt(row);
          this.access();
          await ciphers.share_cipher(original, destination.organizationId as unknown as OrganizationId, ids);
        }
      } finally { ciphers.free(); vault.free(); }
    }, prefs);
  }

  sendLink(id: SendId) {
    this.access();
    const row = this.sends.records.get(String(id));
    if (!row || row.id !== id || this.needsSync || this.mustLock) throw Error('Send unavailable');
    // Decrypt on explicit request only. No link data is retained by the editor.
    const sends = this.client.sends();
    try {
      const view = sends.decrypt_send(row);
      const now = Date.now();
      if (view.id !== id || view.disabled || Date.parse(view.deletionDate) <= now ||
          (view.expirationDate && Date.parse(view.expirationDate) <= now) ||
          (view.maxAccessCount !== undefined && view.accessCount >= view.maxAccessCount)) {
        throw Error('Send unavailable');
      }
      return composeSendLink(this.origin, view);
    } finally { sends.free(); }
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
    this.snapshotRevision = 0;
    this.token = '';
    this.unlockData = undefined;
    this.account = undefined;
    this.teams = [];
    this.collections = [];
    this.collectionRows.clear();
    this.organizationKeys.clear();
    this.sources = new WeakMap();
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
