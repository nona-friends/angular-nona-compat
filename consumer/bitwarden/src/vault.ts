import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, inject, signal, untracked, viewChild, type ElementRef } from '@angular/core';
import { NATIVE_CLIPBOARD } from 'angular-nona-compat';
import { NgTemplateOutlet } from '@angular/common';
import { CopyButtons, copyOptions, copyValue, expandedCopy, needsConfirmation, type CopyField } from './copy.js';
import { CipherType } from '@bitwarden/common/vault/enums';
import { matchesFavorite, matchesFolder, matchesType, matchesVault, matchesSharedFolder, matchesMyItems,
  NO_FOLDER, MY_VAULT } from '@bitwarden/vault/utils/vault-filter-predicates';
import { VaultRemountOnDirective } from '@bitwarden/vault/directives/remount-on.directive';
import { PageComponent } from '@bitwarden/components/layout/page.component';
import { ItemGroupComponent } from '@bitwarden/components/item/item-group.component';
import { CardContentComponent } from '@bitwarden/components/card/card-content.component';
import { EllipsisPipe } from '@bitwarden/angular/ellipsis.pipe';
import { PluralizePipe } from '@bitwarden/angular/pluralize.pipe';
import { newItem, recordChanges, sampleVault, type VaultItem, type Folder } from './model.js';
import { ItemEditorComponent } from './editor.js';
import { BulkComponent, type BulkChange, changeItems } from './bulk.js';
import { DesktopLanguage, type LanguageChoice } from './language.js';
import { SettingsComponent, type Preferences } from './settings.js';
import { ProfileStorage, validAlias } from './storage.js';
import { LocalProfile, RejectedPin, StalePin, type VaultData, type ProfileCredential, type SessionPin } from './profile.js';
import { pinLength } from './pin-policy.js';
import { PinGate } from './pin-gate.js';
import { UnlockMethod } from './upstream/unlock-method.enum.js';
import { AccountGate, type Credentials } from './account.js';
import { AuthenticatorComponent } from './authenticator.js';
import { NewDeviceVerificationComponent } from './device-verification.js';
import type { LoginStep, ResendCode } from './two-factor.js';
import { AuthLayoutComponent, type AuthPage } from './auth-layout.js';
import { DesktopHeaderComponent, DesktopSideNavComponent, NativeNavLogo } from './desktop-nav.js';
import { AuthRoute } from './upstream/angular/auth-route.constant.js';
import { SwitcherComponent } from './switcher.js';
import { profileMenu } from './session-profiles.js';
import { newId } from './sdk.js';
import { compileSearch } from './search.js';
import { prepareCsv } from './csv-import.js';
import { GeneratorHistory } from './generator-history.js';
import { GeneratorComponent } from './generator.js';
import { PasskeyDialog } from './passkey-dialog.js';
import { PasskeyRequest, type PasskeyExample } from './passkey-request.js';
import { ConnectionDialog, inProcessRequest, type ConnectionPrompt } from './connection.js';
import { SshApprovalComponent, type SshPrompt } from './ssh-approval.js';
import { cancelRequests, selectTestOrigin, testOrigin, testOrigins } from '@bitwarden/sdk-internal/nona-http.js';
import { EnvironmentSelectorComponent } from './environment.js';
import type { SendId, SendView } from '@bitwarden/sdk-internal';
import { RegisteredWithoutSession, ServerAccount, type ServerData } from './server.js';
import { RegistrationStart, registrationAllowed, startRegistration, type RegistrationTicket } from './registration.js';
import { SendComponent, type Submission } from './send.js';
import { receiveSend } from './send-link.js';
import { ReceiveSendComponent } from './receive-send.js';
import { MembershipComponent } from './membership.js';
import { SharedFoldersComponent } from './shared-folders.js';
import { allowsImport, type Assignment, type SharedFolder, type SharedCommand, type Team } from './sharing.js';
import { ImportShellComponent, type ImportFormat } from './import-shell.js';
import { ImportDestinationComponent } from './import-destination.js';
import type { ImportTarget } from './server-import.js';
import { prepareBackup } from './backup-data.js';
import { PasswordHintGate, AuthenticationTimeout, requestHint } from './auth-help.js';
import { canExport, readProtectedExport } from './protected-export.js';
import { VaultExport } from './export-dialog.js';
import { VaultChangePassword } from './change-dialog.js';
import { VaultDevices } from './device-dialog.js';
import type { DeviceDisplayData } from './device-data.js';
import type { ChangeRequest } from './change-form.js';
import type { ExportRequest } from './export-form.js';
import { assertItemsFit, validFolderName } from './ui-limits.js';

type Screen = 'start' | 'signup' | 'account' | 'hint' | 'expired' | 'list' | 'create' | 'edit' | 'settings' | 'folders' | 'confirm' |
  'bulk' | 'verify' | 'export' | 'import' | 'generator' | 'send' | 'receive' | 'shared' | 'membership' | 'pin-setup' |
  'authenticator' | 'device' | 'devices' | 'copy' | 'change-password' | 'ssh-request' | 'connection' | 'passkeys';
type Scope = 'All items' | 'Favorites' | 'Archive' | 'Trash';
const defaults: Preferences = { pageSize: 5, showUsername: true, lockMinutes: 5, confirmTrash: true };

@Component({
  standalone: true,
  selector: 'vault-desktop',
  providers: [DesktopLanguage, GeneratorHistory],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  imports: [PageComponent, ItemGroupComponent, CardContentComponent, VaultRemountOnDirective,
    EllipsisPipe, PluralizePipe, ItemEditorComponent, SettingsComponent, BulkComponent, AccountGate, GeneratorComponent,
    SendComponent, ReceiveSendComponent, ImportShellComponent, ImportDestinationComponent, SwitcherComponent, MembershipComponent,
    SharedFoldersComponent, PinGate, PasswordHintGate, AuthenticationTimeout, RegistrationStart, AuthenticatorComponent,
    NewDeviceVerificationComponent, DesktopHeaderComponent, DesktopSideNavComponent, NativeNavLogo,
    AuthLayoutComponent, CopyButtons, NgTemplateOutlet, VaultExport, VaultChangePassword, EnvironmentSelectorComponent,
    VaultDevices, SshApprovalComponent, ConnectionDialog, PasskeyDialog],
  templateUrl: './vault.html',
})
export class VaultDesktop {
  readonly language = inject(DesktopLanguage);
  private readonly generatorHistory = inject(GeneratorHistory);
  readonly label = (key: string) => this.language.label(key);
  readonly screen = signal<Screen>('start');
  readonly folders = signal<Folder[]>([]);
  readonly items = signal<VaultItem[]>([]);
  readonly devices = signal<DeviceDisplayData[]>([]);
  readonly prefs = signal<Preferences>(defaults);
  readonly alias = signal('');
  readonly hintAlias = signal('');
  readonly initialAlias = signal('');
  private registration?: RegistrationTicket;
  private registrationDeadline?: ReturnType<typeof setTimeout>;
  readonly signupState = signal<'checking' | 'enabled' | 'disabled' | 'unknown'>('unknown');
  private configRequest?: AbortController;
  private configReady = Promise.resolve();
  readonly accounts = signal<string[]>([]);
  readonly recent = signal<string[]>([]);
  private readonly pins = new Map<string, { access: SessionPin; remaining: number; length: number }>();
  pinLength() { return this.pins.get(this.alias())?.length ?? 0; }
  readonly pinRemaining = signal(0);
  readonly pinPrompt = signal(false);
  readonly switchMenu = signal<ReturnType<typeof profileMenu> | null>(null);
  readonly alert = signal('');
  readonly interruptedWrite = signal(false);
  readonly busy = signal(false);
  readonly exported = signal('');
  readonly allowPartial = signal(false);
  readonly exportCounts = computed(() => {
    let included = 0, excluded = 0, archived = 0, shared = 0;
    for (const item of this.items()) {
      if (item.deleted) continue;
      if (item.organizationId) { shared++; continue; }
      if (!canExport(item.type)) { excluded++; continue; }
      included++;
      if (item.archived) archived++;
    }
    return { included, excluded, archived, shared };
  });
  readonly files = signal<string[]>([]);
  readonly importFormat = signal<ImportFormat | null>(null);
  readonly importFile = signal('');
  readonly preview = signal<ReturnType<typeof prepareCsv> | null>(null);
  private verifiedAction?: () => void;
  // SDK I/O must not hold Angular stability open. The locked scene has to
  // render even if an earlier save or the SDK key teardown is still pending.
  private pending: Promise<void> = Promise.resolve();
  private generation = 0;
  private profile?: LocalProfile | ServerAccount;
  private connecting?: AbortController;
  private answer?: (code: string | null) => void;
  readonly deviceSending = signal(false);
  readonly deviceSent = signal(false);
  readonly challengeOpen = computed(() => this.screen() === 'device' || this.screen() === 'authenticator');
  private resendAction?: ResendCode;
  private resendRequest?: AbortController;
  private pendingResend: Promise<void> = Promise.resolve();
  readonly available = !!testOrigin();
  readonly environments = testOrigins();
  readonly environment = signal(testOrigin());
  readonly hostname = computed(() => this.environments.length > 1
    ? this.environment()?.slice('http://'.length) ?? '' : '127.0.0.1');
  readonly server = signal<'register' | 'login' | null>(null);
  private readonly accountForm = viewChild(AccountGate);
  readonly routes = AuthRoute;
  // Derive the visible page from the existing session state. A route name
  // cannot initiate a login, enter the vault or unlock an account.
  readonly authPage = computed<(AuthPage & { route: AuthRoute | 'lock' | 'local'; origin: string | null }) | null>(() => {
    const alias = this.alias();
    const server = this.server();
    const page = (route: AuthRoute | 'lock' | 'local', title: string, subtitle = '', hostname = '') =>
      ({ route, title, subtitle, hostname, origin: this.environment() });
    switch (this.screen()) {
      case 'signup': return page(AuthRoute.SignUp, 'Create account');
      case 'hint': return page(AuthRoute.PasswordHint, 'Request password hint');
      case 'expired': return page(AuthRoute.AuthenticationTimeout, 'Authentication timeout');
      case 'device': return page(AuthRoute.NewDeviceVerification, 'Verify your identity',
        'New test device for ' + this.initialAlias() + '@example.invalid. Use the isolated service code.');
      case 'authenticator': return page(AuthRoute.TwoFactor, 'Verify your identity', this.initialAlias() + '@example.invalid');
      case 'account':
        if (server === 'register') return page(AuthRoute.FinishSignUp, 'Set a strong password',
          'Finish creating your test account by setting a password.');
        if (alias) return page('lock', this.language.t('yourVaultIsLockedV2'), alias + '@example.invalid',
          server ? this.hostname() : 'offline.example.invalid');
        if (server) return page(AuthRoute.Login, 'Log in to Bitwarden', 'Isolated test server');
        return page('local', 'Create offline profile');
      default: return null;
    }
  });
  readonly sends = signal<SendView[]>([]);
  readonly displayedLink = signal('');
  readonly receivedSend = signal<Awaited<ReturnType<typeof receiveSend>> | null>(null);
  readonly teams = signal<Team[]>([]);
  readonly collections = signal<SharedFolder[]>([]);
  readonly owner = signal('');
  readonly sharedId = signal('');
  readonly myItemsId = signal('');
  readonly managed = computed(() => this.teams().some(team => team.myItemsId));
  readonly canImport = computed(() => allowsImport(this.teams(), this.collections()));
  readonly selectedTeam = computed(() => this.teams().find(team => team.id === this.owner()));
  readonly personal = MY_VAULT;
  readonly teamFolders = computed(() => this.collections().filter(row => row.organizationId === this.owner()));
  readonly canCreate = computed(() => {
    const team = this.selectedTeam();
    if (!team) return !this.managed() && (!this.owner() || this.owner() === MY_VAULT);
    if (this.myItemsId()) return this.myItemsId() === team.myItemsId;
    return !!this.sharedId() || (!team.myItemsId && this.teamFolders().length === 1);
  });
  readonly chooseOwner = computed(() => this.managed() ?
    'Choose My items or a shared folder in an organization to add an item.' :
    'Choose a shared folder before adding an organization item.');
  private destroyed = false;
  storage?: ProfileStorage;
  readonly selected = signal<VaultItem | null>(null);
  private readonly clipboard = inject(NATIVE_CLIPBOARD);
  private clipboardAllowed = false;
  readonly quickCopy = signal(false);
  readonly passkeyPrompt = signal<PasskeyRequest | null>(null);

  openPasskeyExamples() {
    if (this.destroyed || this.screen() !== 'list' || this.profile || this.alias() || this.server() ||
        this.busy() || this.switchMenu()) return;
    this.clearTask();
    this.screen.set('passkeys');
  }

  testPasskey(example: PasskeyExample) {
    if (this.destroyed || this.screen() !== 'passkeys' || this.profile || this.alias() || this.server() ||
        this.busy() || this.switchMenu() || this.passkeyPrompt() ||
        !['missing', 'duplicate', 'vault-login', 'vault-save'].includes(example)) return;
    const request = new PasskeyRequest(example, current => {
      if (this.passkeyPrompt() === current) this.passkeyPrompt.set(null);
    });
    this.passkeyPrompt.set(request);
    return request.result;
  }

  readonly connectionPrompt = signal<ConnectionPrompt | null>(null);

  testConnection(): Promise<boolean> {
    if (this.destroyed || this.screen() !== 'list' || this.server() || this.busy() ||
        this.switchMenu() || this.connectionPrompt()) return Promise.resolve(false);
    this.clearTask();
    const request = inProcessRequest();
    this.connectionPrompt.set({
      request,
      respond: answer => {
        if (this.connectionPrompt()?.request !== request) return;
        const active = !this.destroyed && this.screen() === 'connection' && !this.switchMenu() && !this.busy();
        const approved = active && answer === true;
        this.connectionPrompt.set(null);
        request.finish(approved);
        if (active) {
          this.back();
          this.alert.set(this.label(approved ? 'Test connection approved once.' : 'Test connection denied.'));
        }
      },
    });
    this.screen.set('connection');
    return request.result;
  }

  private cancelConnection() {
    const current = this.connectionPrompt();
    this.connectionPrompt.set(null);
    current?.request.finish(false);
  }

  readonly sshPrompt = signal<SshPrompt | null>(null);
  private sshSequence = 0;
  private sshPending?: { id: number; item: VaultItem; reply: (allowed: boolean) => void };

  canTestSsh(item: VaultItem) {
    return !this.server() && !item.organizationId && !item.deleted && !item.archived && !item.reprompt &&
      item.type === CipherType.SshKey && !!item.id && !!item.fields.privateKey &&
      !!item.fields.publicKey && !!item.fields.keyFingerprint;
  }

  // In-process fixture only. No agent socket, signing operation or key exchange.
  // The fixture receives a single decision and the dialog only gets display data.
  testSshRequest(cipherId: string, namespace = 'git', forwarding = true): Promise<boolean> {
    if (this.destroyed || this.screen() !== 'list' || this.busy() || this.switchMenu() || this.sshPending) {
      return Promise.resolve(false);
    }
    const item = this.visible().find(row => row.id === cipherId);
    if (!item || !this.canTestSsh(item)) return Promise.resolve(false);
    this.clearTask();
    const id = ++this.sshSequence;
    const decision = new Promise<boolean>(reply => { this.sshPending = { id, item, reply }; });
    this.sshPrompt.set({
      cipherName: item.name, applicationName: namespace ? 'SSH fixture' : this.language.t('unknownApplication'),
      namespace, isAgentForwarding: forwarding, respond: allowed => this.answerSsh(id, allowed),
    });
    this.screen.set('ssh-request');
    return decision;
  }

  private answerSsh(id: number, allow: boolean) {
    const pending = this.sshPending;
    if (!pending || pending.id !== id) return;
    const current = !this.destroyed && !this.busy() && this.screen() === 'ssh-request' && !this.switchMenu();
    const allowed = current && allow === true && this.items().includes(pending.item) && this.canTestSsh(pending.item);
    this.clearSsh(allowed);
    if (current) {
      this.back();
      this.alert.set(this.label(allowed ? 'Test request authorized. Nothing was signed.' : 'Test request denied.'));
    }
  }

  private clearSsh(allowed = false) {
    const pending = this.sshPending;
    this.sshPending = undefined;
    this.sshPrompt.set(null);
    pending?.reply(allowed);
  }

  separateCopyRow(item: VaultItem) {
    // Keep at most five 160-pixel buttons on a single line.
    return expandedCopy(item, this.quickCopy()) || this.canTestSsh(item) ||
      (!!this.server() && !!this.collections().length && !item.archived && !item.organizationId);
  }
  readonly copyRequest = signal<{ id: string; field?: CopyField } | null>(null);
  private readonly editor = viewChild(ItemEditorComponent);
  readonly editorCopyFields = computed<CopyField[]>(() => {
    // Read even outside edit mode. The lazy view query must see removal
    // of the editor so it can drop its cached instance and unsaved fields.
    const editor = this.editor();
    if (this.screen() !== 'edit' || this.busy() || this.switchMenu() || this.copyRequest()) return [];
    const item = this.selected();
    if (!item?.id || item.type !== CipherType.Login || !editor || editor.generating() ||
        editor.item() !== item || !this.visible().includes(item)) return [];
    return copyOptions(item).filter(option => option.enabled).map(option => option.field);
  });
  readonly copyMenu = computed(() => {
    const request = this.copyRequest();
    if (!request) return null;
    const item = this.visible().find(row => row.id === request.id);
    if (!item || item.deleted) return null;
    const options = copyOptions(item).filter(option => option.enabled &&
      (!request.field || request.field === option.field));
    return { name: item.name, options };
  });
  readonly scopes: Scope[] = ['All items', 'Favorites', 'Archive', 'Trash'];
  readonly scope = signal<Scope>('All items');
  readonly navigationOpen = signal(true);
  readonly scopeLabels = computed(() => ({
    'All items': this.language.t('allItems'), Favorites: this.language.t('favorites'),
    Archive: this.language.t('archiveNoun'), Trash: this.language.t('trash'),
  }));
  readonly desktopTitle = computed(() => {
    const title = this.alias() ? this.alias() + ' · ' + this.label(this.server() ? 'Test server' : 'Offline vault')
      : this.label('Sample vault');
    return this.screen() === 'list' ? title + ' · ' + this.scopeLabels()[this.scope()] : title;
  });
  readonly query = signal('');
  private readonly searchInput = viewChild<ElementRef<{ focus(): void }>>('searchInput');
  readonly folderId = signal('');
  readonly type = signal<CipherType | null>(null);
  readonly page = signal(0);
  readonly descending = signal(false);
  readonly folderName = signal('');
  readonly folderOffset = signal(0);
  readonly folderRows = computed(() => this.folders().slice(this.folderOffset(), this.folderOffset() + 6));
  readonly editingFolder = signal('');
  readonly noFolder = NO_FOLDER;
  readonly types = Object.values(CipherType);
  readonly typeLabels = computed<Record<CipherType, string>>(() => ({
    [CipherType.Login]: this.language.t('typeLogin'), [CipherType.SecureNote]: this.language.t('typeSecureNote'),
    [CipherType.Card]: this.language.t('typeCard'), [CipherType.Identity]: this.language.t('typeIdentity'),
    [CipherType.SshKey]: this.language.t('typeSshKey'), [CipherType.BankAccount]: this.language.t('typeBankAccount'),
    [CipherType.DriversLicense]: this.label('Driver’s license'), [CipherType.Passport]: this.language.t('typePassport'),
  }));
  private timeout?: ReturnType<typeof setTimeout>;
  private sessionDeadline?: ReturnType<typeof setTimeout>;
  private syncTimer?: ReturnType<typeof setTimeout>;
  private revisionCheck = Promise.resolve();
  readonly syncWarning = signal('');

  readonly searchPlan = computed(() => compileSearch(this.query(), this.items(), this.folders()));
  readonly results = computed(() => {
    const scope = this.scope();
    const search = this.searchPlan();
    const folder = this.folderId() ? [this.folderId()] : undefined;
    const owner = this.owner() ? [this.owner()] : undefined;
    const shared = this.sharedId() ? [this.sharedId()] : undefined;
    const mine = this.myItemsId();
    if (mine && this.selectedTeam()?.myItemsId !== mine) return [];
    const direction = this.descending() ? -1 : 1;
    return this.items().filter(item => {
      if (scope === 'Trash' ? !item.deleted : item.deleted || item.archived !== (scope === 'Archive')) return false;
      if (!matchesVault(item, owner) || !matchesSharedFolder(item, shared) ||
          (mine && !matchesMyItems(item, true, mine)) ||
          !matchesFavorite(item, scope === 'Favorites') || !matchesFolder(item, folder) ||
          !matchesType(item, this.type())) return false;
      return search.matches(item);
    }).sort((a, b) => direction * a.name.localeCompare(b.name));
  });
  readonly pages = computed(() => Math.max(1, Math.ceil(this.results().length / this.prefs().pageSize)));
  readonly currentPage = computed(() => Math.min(this.page(), this.pages() - 1));
  readonly visible = computed(() => {
    const size = this.prefs().pageSize;
    const start = this.currentPage() * size;
    return this.results().slice(start, start + size);
  });

  constructor() {
    try {
      const storage = new ProfileStorage();
      this.accounts.set(storage.names());
      this.storage = storage;
    } catch { this.alert.set('Private test storage unavailable. Check the directory and permissions.'); }
    if (this.available) this.refreshSignup();
  }

  refreshSignup() {
    if (!this.available || this.destroyed || this.screen() !== 'start' || this.configRequest) return;
    this.loadConfig();
  }

  changeEnvironment(origin: string) {
    if (this.destroyed || this.busy() || this.switchMenu() || this.profile || this.alias() ||
        this.server() !== 'login' || (this.screen() !== 'account' && this.screen() !== 'hint') ||
        this.environment() === origin || !this.environments.includes(origin) || !selectTestOrigin(origin)) return;
    this.configRequest?.abort();
    this.initialAlias.set('');
    this.hintAlias.set('');
    this.accountForm()?.clearEnvironment();
    this.alert.set('');
    this.environment.set(origin);
    this.loadConfig();
  }

  private loadConfig() {
    const request = this.configRequest = new AbortController();
    this.signupState.set('checking');
    this.configReady = registrationAllowed(request.signal).then(allowed => {
      if (!request.signal.aborted) this.signupState.set(allowed ? 'enabled' : 'disabled');
    }).catch(() => {
      if (!request.signal.aborted) this.signupState.set('unknown');
    }).finally(() => {
      if (this.configRequest === request) this.configRequest = undefined;
    });
  }

  async settled() {
    await this.configReady;
    await this.revisionCheck;
    // A failed shared refresh may queue a lock before the first operation returns.
    let current;
    do { current = this.pending; await current; } while (current !== this.pending);
  }

  private transact(operation: () => Promise<void>, message: string,
                   kind: 'user' | 'lock' | 'background' = 'user') {
    if ((this.busy() && kind !== 'lock') || this.destroyed) return;
    const generation = ++this.generation;
    this.busy.set(true);
    if (kind !== 'background') this.alert.set('');
    this.pending = this.pending.then(async () => {
      try { await operation(); }
      catch {
        if (!this.destroyed && this.generation === generation) {
          if (this.profile instanceof ServerAccount && this.profile.mustLock) {
            this.lock();
            this.alert.set('Cannot confirm access to server data. Sign in again.');
          } else if (kind === 'background') this.syncWarning.set(message);
          else this.alert.set(message);
        }
      }
      finally {
        if (this.generation === generation) {
          this.busy.set(false);
          if (this.destroyed) this.profile?.dispose();
          else if (kind !== 'background') this.activity();
        }
      }
    });
  }

  choose(alias: string, server: 'register' | 'login' | null = null) {
    if (server === 'register' && this.signupState() !== 'enabled') return;
    this.switchMenu.set(null);
    this.clearRegistration();
    this.initialAlias.set('');
    this.hintAlias.set('');
    this.server.set(server);
    this.alias.set(alias);
    this.pinRemaining.set(server ? 0 : this.pins.get(alias)?.remaining ?? 0);
    this.pinPrompt.set(this.pinRemaining() > 0);
    this.alert.set('');
    this.screen.set(server === 'register' ? 'signup' : 'account');
  }

  private clearRegistration() {
    this.registration = undefined;
    clearTimeout(this.registrationDeadline);
    this.registrationDeadline = undefined;
  }

  registrationLogin(alias: string) {
    if (this.busy() || this.profile || this.screen() !== 'signup') return;
    this.choose('', 'login');
    if (validAlias(alias)) this.initialAlias.set(alias);
  }

  beginRegistration(alias: string) {
    if (!this.available || this.signupState() !== 'enabled' || this.profile || this.busy() || this.screen() !== 'signup' ||
        this.server() !== 'register' || !validAlias(alias)) return;
    const connection = this.connecting = new AbortController();
    this.transact(async () => {
      try {
        const ticket = await startRegistration(alias, connection.signal);
        if (this.destroyed || connection.signal.aborted || this.screen() !== 'signup') return;
        if (!ticket) {
          this.alert.set('This server requires email verification. The isolated client cannot receive mail.');
          return;
        }
        this.registration = ticket;
        this.initialAlias.set(alias);
        this.screen.set('account');
        this.registrationDeadline = setTimeout(() => {
          if (this.registration !== ticket || this.busy()) return;
          this.choose('', 'register');
          this.alert.set('Registration expired. Enter the alias again.');
        }, Math.max(0, ticket.expiresAt - Date.now()));
      } finally { this.connecting = undefined; }
    }, 'Could not start registration. Check the isolated service or sign in.');
  }

  openSwitcher() {
    if (this.destroyed || !this.storage || this.profile instanceof ServerAccount ||
        (!this.authPage() && !['start', 'list'].includes(this.screen()))) return;
    const challenge = this.challengeOpen();
    if (challenge) {
      if (!this.busy() || !this.answer || !this.connecting || this.connecting.signal.aborted ||
          this.profile || this.switchMenu() || !this.recent().length) return;
      // Discard the code, any pending resend and the SDK sign-in. The
      // transaction retains its busy flag until the SDK client is disposed.
      this.completeChallenge(null);
      this.connecting.abort();
    } else if (this.busy()) return;
    // Opening the menu destroys the credential controls. Keep the current
    // alias only. Cancelling a challenge has already returned to 'account'
    // but its form does not exist yet. Keep the pending login alias then.
    if (!challenge && this.screen() === 'account' && !this.alias() && this.server() !== 'register' && !this.switchMenu()) {
      const name = this.accountForm()?.name() ?? '';
      this.initialAlias.set(validAlias(name) ? name : '');
    }
    this.alert.set('');
    this.switchMenu.set(profileMenu(this.recent(), this.server() ? '' : this.alias(),
      this.profile instanceof LocalProfile));
  }

  switchProfile(alias: string) {
    const menu = this.switchMenu();
    if (!menu || this.busy() || (alias ? !menu.inactive.some(entry => entry.id === alias) : !menu.canAddAccount)) return;
    // Clear the previous vault immediately. Its SDK lock must settle before
    // the destination's form accepts input.
    if (this.profile) this.lock();
    else this.end();
    this.choose(alias);
  }

  forgetProfile(alias: string) {
    if (this.busy() || !this.switchMenu()?.inactive.some(entry => entry.id === alias)) return;
    this.recent.update(ids => ids.filter(id => id !== alias));
    this.pins.delete(alias);
    this.openSwitcher();
  }

  openHint(alias: string, origin: string | null) {
    if (!origin || origin !== testOrigin()) return;
    if (this.profile || this.busy() || this.screen() !== 'account' || this.server() !== 'login') return;
    this.alert.set('');
    this.hintAlias.set(this.alias() || alias);
    this.screen.set('hint');
  }

  returnToLogin() {
    if (this.profile || this.server() !== 'login' || !['hint', 'expired'].includes(this.screen())) return;
    const alias = this.screen() === 'hint' ? this.hintAlias() : this.initialAlias();
    this.initialAlias.set(this.alias() || (validAlias(alias) ? alias : ''));
    this.hintAlias.set('');
    this.alert.set('');
    this.screen.set('account');
  }

  // A native input can arrive after the selection event but before Angular
  // destroys the old view. Only the active service may update this draft.
  editHint(alias: string, origin: string | null) {
    if (!origin || origin !== testOrigin() || this.alias() || this.busy() || this.screen() !== 'hint') return;
    this.hintAlias.set(alias);
  }

  sendHint(alias: string, origin: string | null) {
    if (!origin || origin !== testOrigin()) return;
    if (this.profile || this.busy() || this.screen() !== 'hint' || this.server() !== 'login') return;
    if (alias !== (this.alias() || this.hintAlias())) return;
    const connection = this.connecting = new AbortController();
    this.transact(async () => {
      try {
        await requestHint(alias, connection.signal);
        if (this.destroyed || connection.signal.aborted) return;
        this.returnToLogin();
        this.alert.set('Request accepted. If the test account has a hint, it was queued in the test mailbox.');
      } finally { this.connecting = undefined; }
    }, 'Could not request a hint. Check the isolated test service.');
  }

  completeChallenge(code: string | null) {
    if (this.screen() === 'device' && code !== null && this.deviceSending()) return;
    if (this.screen() === 'authenticator' || this.screen() === 'device') this.answer?.(code);
  }

  resendSettled() { return this.pendingResend; }

  resendDeviceCode() {
    const action = this.resendAction;
    if (this.destroyed || this.screen() !== 'device' || !this.answer || !action ||
        this.deviceSending() || this.deviceSent()) return;
    const request = this.resendRequest = new AbortController();
    const current = () => this.resendRequest === request && !this.destroyed && !request.signal.aborted;
    this.alert.set('');
    this.deviceSending.set(true);
    this.pendingResend = action(request.signal).then(() => {
      if (!current()) return;
      this.deviceSent.set(true);
      this.alert.set('A replacement code is ready in the test fixture.');
    }, () => {
      if (current()) this.alert.set('Could not resend the verification code. Try again.');
    }).finally(() => {
      if (!current()) return;
      this.resendRequest = undefined;
      this.deviceSending.set(false);
    });
  }

  private promptCode(alias: string, signal: AbortSignal, step: LoginStep, resend?: ResendCode): Promise<string | null> {
    if (signal.aborted || this.destroyed || this.answer) return Promise.resolve(null);
    this.initialAlias.set(alias);
    this.server.set('login');
    this.signupState.set('disabled');
    this.resendAction = resend;
    this.screen.set(step);
    return new Promise(resolve => {
      const finish = (code: string | null, expired = false) => {
        if (this.answer !== finish) return;
        this.answer = undefined;
        this.resendAction = undefined;
        this.resendRequest?.abort();
        this.resendRequest = undefined;
        this.deviceSending.set(false);
        this.deviceSent.set(false);
        clearTimeout(deadline);
        signal.removeEventListener('abort', cancel);
        if (!this.destroyed) {
          this.alert.set('');
          this.screen.set(expired && step === 'device' ? 'expired' : 'account');
        }
        resolve(code);
      };
      const cancel = () => finish(null);
      this.answer = finish;
      const deadline = setTimeout(() => finish(null, true), 120_000);
      signal.addEventListener('abort', cancel, { once: true });
    });
  }

  authenticate(request: Credentials, origin: string | null) {
    if (this.switchMenu() || this.screen() !== 'account' || this.busy()) return;
    const mode = this.server();
    if (mode) {
      if (!this.available || !origin || origin !== testOrigin() || this.busy()) return;
      const ticket = mode === 'register' ? this.registration : undefined;
      if (mode === 'register' && (!ticket || ticket.alias !== request.alias || ticket.expiresAt <= Date.now())) {
        this.choose('', 'register');
        this.alert.set('Registration expired. Enter the alias again.');
        return;
      }
      if (ticket) this.clearRegistration();
      const connection = this.connecting = new AbortController();
      let challenge: 'cancelled' | 'answered' | undefined;
      let challengeStep: LoginStep | undefined;
      this.transact(async () => {
        try {
          const { profile, data } = await ServerAccount.connect(request.alias, request.password,
            defaults, connection.signal, ticket, request.includeHint, async (step, resend) => {
              challengeStep = step;
              const code = await this.promptCode(request.alias, connection.signal, step, resend);
              challenge = code === null ? 'cancelled' : 'answered';
              return connection.signal.aborted ? null : code;
            });
          if (this.destroyed || this.connecting !== connection || connection.signal.aborted) {
            profile.dispose();
            return;
          }
          this.configRequest?.abort();
          this.signupState.set('disabled');
          this.profile = profile;
          this.generatorHistory.open();
          // Account expiry applies even if the user disables the inactivity timer.
          const remaining = profile.sessionRemaining;
          if (!remaining) { this.lock(true); return; }
          this.sessionDeadline = setTimeout(() => {
            if (this.profile === profile) this.lock(true);
          }, remaining);
          this.alias.set(profile.alias);
          this.initialAlias.set('');
          this.server.set('login');
          this.install(data);
          this.show('All items');
          this.scheduleSync(profile);
        } catch (error) {
          if (connection.signal.aborted || this.connecting !== connection) return;
          if (!this.destroyed && challenge && !this.profile) {
            if (this.screen() === 'expired') return;
            const registered = error instanceof RegisteredWithoutSession ? 'Account created. ' : '';
            if (challengeStep === 'device') {
              this.alert.set(registered + (challenge === 'cancelled' ? 'Device verification cancelled. Sign in again.' :
                'Could not open the vault after entering the verification code. Sign in again.'));
              return;
            }
            this.alert.set(registered + (challenge === 'cancelled' ? 'Two-step login cancelled or expired. Sign in again.' :
              'Could not finish two-step login. Sign in again.'));
            return;
          }
          if (!this.destroyed && ticket && !this.profile) {
            if (error instanceof RegisteredWithoutSession) {
              this.signupState.set('disabled');
              this.choose('', 'login');
              this.initialAlias.set(request.alias);
              this.alert.set('Account created. Sign in again to open the vault.');
              return;
            }
            // An interrupted finish can have succeeded remotely. Never replay its ticket.
            this.choose('', 'register');
          }
          throw error;
        } finally { this.connecting = undefined; }
      }, mode === 'register' ? 'Registration or sign-in failed. Try signing in before registering again.' :
        'Sign-in failed. Check the test password, account and isolated service.');
      return;
    }
    if (this.pinPrompt() || (this.alias() && this.alias() !== request.alias)) return;
    this.openLocal(request.alias, { method: UnlockMethod.MasterPassword, value: request.password });
  }

  usePin(enabled: boolean) {
    if (this.screen() !== 'account' || this.busy() || this.server() || !this.pins.has(this.alias())) return;
    this.pinPrompt.set(enabled);
    this.alert.set('');
  }

  unlockWithPin(pin: string) {
    const alias = this.alias();
    const entry = this.pins.get(alias);
    if (!pin || !entry?.remaining || !this.pinPrompt() || this.screen() !== 'account' ||
        this.busy() || this.switchMenu() || this.server()) return;
    this.openLocal(alias, { method: UnlockMethod.Pin, value: pin, access: entry.access });
  }

  private openLocal(alias: string, credential: ProfileCredential) {
    const storage = this.storage;
    if (!storage) return;
    if (!this.recent().includes(alias) && !profileMenu(this.recent(), '', false).canAddAccount) {
      this.alert.set('Account limit reached. Use Switch account to forget an inactive profile first.');
      return;
    }
    const create = !this.alias();
    this.transact(async () => {
      const initial = create ? { ...sampleVault(), prefs: defaults } : undefined;
      let opened: Awaited<ReturnType<typeof LocalProfile.open>>;
      try { opened = await LocalProfile.open(storage, alias, credential, initial); }
      catch (error) {
        const entry = this.pins.get(alias);
        if (credential.method !== UnlockMethod.Pin || !entry || this.destroyed) throw error;
        if (error instanceof StalePin) {
          this.pins.delete(alias);
          this.choose(alias);
          this.alert.set('The profile has changed. Use its password.');
          return;
        }
        if (!(error instanceof RejectedPin)) throw error;
        this.pinRemaining.set(--entry.remaining);
        if (!entry.remaining) {
          this.pins.delete(alias);
          this.recent.update(ids => ids.filter(id => id !== alias));
          this.end();
          this.alert.set('PIN attempts exhausted. Select the local profile and enter its password.');
        } else this.alert.set('Unable to unlock with this PIN.');
        return;
      }
      const { profile, data } = opened;
      if (this.destroyed) { profile.dispose(); return; }
      try { this.generatorHistory.open(profile); }
      catch (error) { profile.dispose(); throw error; }
      this.profile = profile;
      this.alias.set(profile.alias);
      this.pinPrompt.set(false);
      const entry = this.pins.get(alias);
      if (entry) {
        if (profile.accepts(entry.access)) entry.remaining = 5;
        else this.pins.delete(alias);
      }
      this.pinRemaining.set(this.pins.get(alias)?.remaining ?? 0);
      this.recent.update(ids => [profile.alias, ...ids.filter(id => id !== profile.alias)]);
      if (create) this.accounts.update(names => [...names, profile.alias].sort());
      this.install(data);
      this.show('All items');
    }, create ? 'Could not create the profile. Check the alias and storage.' :
      'Unable to unlock this profile. Check the test password and local data.');
  }

  private install(data: VaultData | ServerData) {
    if ('sends' in data) {
      if (!(this.profile instanceof ServerAccount) || this.profile.mustLock) throw Error('Sign-in required');
      this.syncWarning.set('');
      this.sends.set(data.sends);
      this.teams.set(data.teams);
      this.collections.set(data.collections);
      if (this.owner() && this.owner() !== MY_VAULT && !data.teams.some(team => team.id === this.owner())) {
        this.filterOwner('');
      } else if (this.sharedId() && !this.teamFolders().some(row => row.id === this.sharedId())) {
        this.filterShared('');
      }
    }
    this.items.set(data.items);
    this.folders.set(data.folders);
    this.prefs.set(data.prefs);
  }

  ownerName(item: VaultItem) {
    if (!item.organizationId) return 'My vault';
    return this.teams().find(team => team.id === item.organizationId)?.name ?? 'Unavailable organization';
  }

  filterOwner(id: string) {
    if (id && id !== MY_VAULT && !this.teams().some(team => team.id === id)) return;
    this.owner.set(id);
    this.filterShared('');
  }

  filterShared(id: string) {
    if (id && !this.teamFolders().some(row => row.id === id)) return;
    this.myItemsId.set('');
    this.sharedId.set(id);
    this.page.set(0);
  }

  openShared({organizationId, collectionId}: {organizationId: string; collectionId: string}) {
    const team = this.teams().find(row => row.id === organizationId);
    if (organizationId && organizationId !== MY_VAULT && !team) return;
    const mine = !!collectionId && collectionId === team?.myItemsId;
    if (team ? !mine && !this.collections().some(row => row.id === collectionId &&
        row.organizationId === team.id) : !!collectionId) return;
    this.show('All items');
    this.filterOwner(organizationId);
    if (mine) this.myItemsId.set(collectionId);
    else this.filterShared(collectionId);
  }

  loadDevices(remove?: DeviceDisplayData) {
    const profile = this.profile;
    const opening = this.screen() === 'list';
    if (this.destroyed || this.busy() || !(profile instanceof ServerAccount) ||
        (!opening && this.screen() !== 'devices') ||
        (remove && (opening || remove.isCurrentDevice || !this.devices().includes(remove)))) return;
    this.devices.set([]);
    this.screen.set('devices');
    this.transact(async () => {
      const rows = await profile.devices(this.label, remove);
      if (this.destroyed || this.profile !== profile || this.screen() !== 'devices') return;
      this.devices.set(rows);
      if (!opening) this.alert.set(this.label(remove ? 'Device removed from test history' : 'Devices refreshed'));
    }, this.label('Could not confirm device history. Refresh to try again.'));
  }

  manageShared(command: SharedCommand) {
    const profile = this.profile;
    if (!(profile instanceof ServerAccount) || this.screen() !== 'shared') return;
    this.transact(async () => {
      const data = await profile.manage(command, this.prefs());
      if (!this.destroyed && this.profile === profile) this.install(data);
    }, 'Could not confirm the shared folder change. Return to the vault and sync before retrying.');
  }

  membership(item: VaultItem) {
    if (!(this.profile instanceof ServerAccount) || this.busy() || item.deleted || item.archived) return;
    const open = () => { this.selected.set(item); this.screen.set('membership'); };
    if (item.reprompt) this.verify(open);
    else open();
  }

  assign(destination: Assignment) {
    const profile = this.profile;
    const item = this.selected();
    if (!(profile instanceof ServerAccount) || !item || this.screen() !== 'membership') return;
    this.transact(async () => {
      const data = await profile.assign(item, destination, this.prefs());
      if (this.destroyed || this.profile !== profile) return;
      this.install(data);
      this.openShared({organizationId: destination.organizationId, collectionId: destination.collectionIds[0]});
    }, 'Could not confirm the assignment. Return to the vault and sync before retrying.');
  }

  // Desktop schedules a one-shot check every five minutes. The fixture
  // has no push transport, so each idle list check queries the revision.
  private scheduleSync(profile: ServerAccount) {
    if (this.destroyed || this.profile !== profile) return;
    const handle = setTimeout(() => {
      if (this.destroyed || this.profile !== profile || this.syncTimer !== handle) return;
      this.syncTimer = undefined;
      this.revisionCheck = this.backgroundSync(profile).finally(() => this.scheduleSync(profile));
    }, 5 * 60_000);
    this.syncTimer = handle;
  }

  private async backgroundSync(profile: ServerAccount) {
    if (this.busy() || this.screen() !== 'list' || this.switchMenu()) return;
    const generation = this.generation;
    try {
      const changed = await profile.needsRefresh();
      // Keep edits and foreground operations authoritative while the lightweight
      // request is in flight. A later check will pick up any missed changes.
      if (this.destroyed || this.profile !== profile || this.generation !== generation ||
          this.screen() !== 'list' || this.busy() || this.switchMenu()) return;
      if (changed) {
        this.sync(true);
        await this.pending;
      } else this.syncWarning.set('');
    } catch {
      if (this.destroyed || this.profile !== profile) return;
      if (profile.mustLock) {
        this.lock();
        this.alert.set('Cannot confirm access to server data. Sign in again.');
      } else if (this.generation === generation) {
        this.syncWarning.set('Could not check for updates. Automatic sync will retry.');
      }
    }
  }

  sync(background = false) {
    const profile = this.profile;
    if (!(profile instanceof ServerAccount) || this.screen() !== 'list') return;
    this.transact(async () => {
      const data = await profile.sync(this.prefs());
      if (this.destroyed || this.profile !== profile) return;
      this.install(data);
      const folder = this.folderId();
      if (folder && folder !== NO_FOLDER && !data.folders.some(row => row.id === folder)) this.selectFolder('');
      this.page.set(this.currentPage());
      if (!background) this.alert.set('Sync complete');
    }, 'Sync failed. The previous vault is still displayed. Retry or sign in again.',
    background ? 'background' : 'user');
  }

  showSendLink(id: SendId) {
    if (!(this.profile instanceof ServerAccount) || this.busy() || this.screen() !== 'send') return;
    this.alert.set('');
    try { this.displayedLink.set(this.profile.sendLink(id)); }
    catch { this.alert.set('Cannot show this link. Sync the vault and check Send availability.'); }
  }

  openRecipient() {
    if (this.profile || !this.available || this.busy() || this.screen() !== 'start') return;
    this.clearTask();
    this.screen.set('receive');
  }

  receive(raw: string) {
    const active = () => !this.destroyed && !this.profile && this.screen() === 'receive';
    if (!active() || this.busy() || this.receivedSend()) return;
    this.transact(async () => {
      try {
        const result = await receiveSend(raw, active);
        if (active()) this.receivedSend.set(result);
      } catch (error) {
        if (active()) throw error;
      }
    }, 'Cannot open this Send. Check the link or ask the sender about access.');
  }

  changeSend(change: Submission | { remove: SendId }) {
    const profile = this.profile;
    if (!(profile instanceof ServerAccount) || this.screen() !== 'send') return;
    this.transact(async () => {
      const data = await profile.send(change, this.prefs());
      if (!this.destroyed && this.profile === profile) this.install(data);
    }, 'Could not confirm Send. Return to the vault and sync before retrying.');
  }

  private verify(action: () => void) {
    if (!this.profile || this.busy()) return;
    this.alert.set('');
    this.verifiedAction = action;
    this.screen.set('verify');
  }

  openPasswordChange() {
    if (this.busy() || this.screen() !== 'settings' || !(this.profile instanceof LocalProfile)) return;
    this.alert.set('');
    this.screen.set('change-password');
  }

  changePassword(request: ChangeRequest) {
    const profile = this.profile;
    if (!(profile instanceof LocalProfile) || this.screen() !== 'change-password') return;
    this.transact(async () => {
      if (this.destroyed || this.profile !== profile || this.screen() !== 'change-password' || !request.active()) return;
      profile.changePassword(request.current, request.next);
      this.pins.delete(profile.alias);
      this.pinRemaining.set(0);
      // Success closes the pinned dialog. Always leave the session after
      // changing credentials even if the view was detached in the meantime.
      try { request.saved(); }
      finally { if (this.profile === profile) this.lock(); }
    }, 'Password change failed. Check the current password or reopen the profile.');
  }

  closePasswordChange(saved: boolean) {
    if (this.screen() !== 'change-password' || !(this.profile instanceof LocalProfile)) return;
    if (saved) this.lock();
    else if (!this.busy()) {
      this.alert.set('');
      this.screen.set('settings');
    }
  }

  pinSettings(action: 'setup' | 'remove') {
    if (!(this.profile instanceof LocalProfile) || this.screen() !== 'settings') return;
    this.verify(() => {
      if (action === 'setup') this.screen.set('pin-setup');
      else {
        this.pins.delete(this.alias());
        this.pinRemaining.set(0);
        this.alert.set('PIN disabled. Enter your profile password after locking.');
      }
    });
  }

  setPin(pin: string) {
    if (!(this.profile instanceof LocalProfile) || this.screen() !== 'pin-setup' || this.busy()) return;
    try {
      const access = this.profile.enrollPin(pin);
      this.pins.set(this.alias(), {access, remaining: 5, length: pinLength(pin)});
      this.pinRemaining.set(5);
      this.back();
      this.alert.set('PIN enabled until you close the app.');
    } catch { this.alert.set('Unable to set this PIN.'); }
  }

  confirmPassword(password: string) {
    const action = this.verifiedAction;
    if (!this.profile || !action || this.screen() !== 'verify' || this.busy()) return;
    try { this.profile.verifyPassword(password); }
    catch {
      if (this.profile instanceof ServerAccount && this.profile.mustLock) this.lock();
      else this.alert.set('Incorrect profile password.');
      return;
    }
    this.verifiedAction = undefined;
    this.alert.set('');
    this.back();
    action();
  }

  private change(patch: Partial<VaultData>, after: () => void) {
    const profile = this.profile;
    const previous = { items: this.items(), folders: this.folders(), prefs: this.prefs() };
    const next = { ...previous, ...patch };
    if (patch.items) {
      const now = new Date().toISOString();
      const old = new Map(this.items().map(item => [item.id, item]));
      next.items = patch.items.map(item => old.get(item.id) === item ? item : {
        ...item, creationDate: item.creationDate ?? now,
        revisionDate: this.importFormat() === 'bitwardenjson' && !old.has(item.id) ? item.revisionDate ?? now : now,
        archivedDate: item.archived ? item.archivedDate ?? now : undefined,
        deletedDate: item.deleted ? item.deletedDate ?? now : undefined,
      });
    }
    try { assertItemsFit(next.items, next.folders); }
    catch { this.alert.set('This change exceeds a native field limit. Shorten the text and try again.'); return; }
    const commit = (data: VaultData | ServerData = next) => { this.install(data); after(); };
    if (!profile) { commit(); return; }
    const write = () => this.transact(async () => {
      let data: ServerData | undefined;
      try {
        if (profile instanceof ServerAccount) data = await profile.save(previous, next);
        else await profile.save(next);
      }
      catch (error) {
        if (!this.destroyed && this.profile !== profile && profile instanceof LocalProfile) this.interruptedWrite.set(true);
        throw error;
      }
      if (!this.destroyed && this.profile === profile) commit(data);
    }, profile instanceof ServerAccount ? 'Could not confirm change. Return to the vault and sync before retrying.' :
      'Change not saved. Check the fields or reopen the profile if another session changed it.');
    // An editor already went through the reprompt when it opened. Bulk changes,
    // folder removal, inline actions and deletion reach the same check here.
    if (patch.items) {
      const retained = new Set(patch.items);
      const editing = this.screen() === 'edit' ? this.selected() : null;
      if (this.items().some(item => item.reprompt && item !== editing && !retained.has(item))) {
        this.verify(write);
        return;
      }
    }
    write();
  }

  start() {
    this.generatorHistory.open();
    this.alert.set('');
    const sample = sampleVault();
    this.items.set(sample.items);
    this.folders.set(sample.folders);
    this.show('All items');
    this.activity();
  }

  activity() {
    clearTimeout(this.timeout);
    const minutes = this.prefs().lockMinutes;
    if (!this.destroyed && !['start', 'signup', 'account', 'hint', 'expired', 'authenticator', 'device'].includes(this.screen()) && minutes > 0) {
      this.timeout = setTimeout(() => this.profile ? this.lock() : this.end(), minutes * 60_000);
    }
  }

  end() {
    this.generatorHistory.close();
    this.clipboardAllowed = false;
    this.navigationOpen.set(true);
    if (this.screen() === 'receive' && this.busy()) cancelRequests('recipient');
    this.clearRegistration();
    this.initialAlias.set('');
    clearTimeout(this.timeout);
    clearTimeout(this.sessionDeadline);
    clearTimeout(this.syncTimer);
    this.syncTimer = undefined;
    this.syncWarning.set('');
    this.clearTask();
    this.items.set([]);
    this.folders.set([]);
    this.sends.set([]);
    this.teams.set([]);
    this.collections.set([]);
    this.filterOwner('');
    this.server.set(null);
    this.selected.set(null);
    this.folderName.set('');
    this.editingFolder.set('');
    this.query.set('');
    this.folderId.set('');
    this.prefs.set(defaults);
    this.alias.set('');
    this.hintAlias.set('');
    this.pinPrompt.set(false);
    this.pinRemaining.set(0);
    this.type.set(null);
    this.scope.set('All items');
    this.descending.set(false);
    this.page.set(0);
    this.folderOffset.set(0);
    // Re-evaluate lazy computeds before hiding them so their caches release item references.
    untracked(() => { this.results(); this.visible(); this.folderRows(); this.teamFolders(); });
    this.screen.set('start');
  }

  lock(expired = false) {
    const profile = this.profile;
    if (!profile) return;
    this.profile = undefined;
    if (profile instanceof ServerAccount) profile.cancel();
    this.end();
    this.choose(profile.alias, profile instanceof ServerAccount ? 'login' : null);
    if (profile instanceof ServerAccount && (expired || !profile.sessionRemaining)) this.screen.set('expired');
    this.transact(() => profile.lock(), 'Could not finish SDK lock. The client was closed.', 'lock');
  }

  private clearCopy() {
    this.copyRequest.set(null);
    untracked(() => this.copyMenu());
  }

  private clearTask() {
    this.passkeyPrompt()?.cancel();
    this.cancelConnection();
    this.clearSsh();
    this.devices.set([]);
    this.clearCopy();
    this.displayedLink.set('');
    this.receivedSend.set(null);
    this.switchMenu.set(null);
    this.verifiedAction = undefined;
    this.preview.set(null);
    this.files.set([]);
    this.importFormat.set(null);
    this.importFile.set('');
    this.exported.set('');
    this.allowPartial.set(false);
    this.alert.set('');
  }

  openImport() {
    if (this.busy() || !this.profile || !this.storage?.persistent || !this.canImport()) return;
    this.clearTask();
    this.screen.set('import');
  }

  selectSource(format: ImportFormat) {
    if (this.busy() || !this.profile || !this.storage?.persistent ||
        this.screen() !== 'import' || this.importFormat() ||
        (format !== 'bitwardencsv' && format !== 'bitwardenjson')) return;
    this.alert.set('');
    try {
      this.files.set(format === 'bitwardencsv' ? this.storage.csvFiles() : this.storage.backupFiles());
      this.importFormat.set(format);
    } catch { this.alert.set('Cannot list files in the private test directory.'); }
  }

  previewImport(file: string) {
    if (!this.profile || !this.storage?.persistent || this.screen() !== 'import' ||
        this.importFormat() !== 'bitwardencsv' || this.busy() || this.preview() || !this.files().includes(file)) return;
    this.alert.set('');
    try {
      this.preview.set(prepareCsv(this.storage.csv(file), this.folders()));
      this.importFile.set(file);
    } catch {
      this.alert.set('Cannot import this CSV. Check file permissions, size, columns and item types.');
    }
  }

  backToFile() {
    if (this.screen() !== 'import' || this.busy() || !(this.profile instanceof ServerAccount)) return;
    this.preview.set(null);
    this.alert.set('');
  }

  importToServer(target: ImportTarget) {
    const profile = this.profile;
    const preview = this.preview();
    if (!(profile instanceof ServerAccount) || !preview || this.busy() ||
        this.screen() !== 'import' || !this.importFormat()) return;
    this.transact(async () => {
      const data = await profile.importBatch(preview, target, this.prefs());
      if (this.profile !== profile || this.destroyed) return;
      this.install(data);
      this.openShared({ ...target, organizationId: target.organizationId || (data.teams.length ? MY_VAULT : '') });
      this.alert.set('Import complete. Added ' + preview.items.length + ' item(s) and ' + preview.folders.length + ' folder(s).');
    }, 'Unable to confirm import. Sync and check the vault before retrying.');
  }

  importBackup() {
    const preview = this.preview();
    if (!(this.profile instanceof LocalProfile) || !preview || this.busy() ||
        this.screen() !== 'import' || !this.importFormat()) return;
    this.change({
      items: [...this.items(), ...preview.items],
      folders: [...this.folders(), ...preview.folders],
    }, () => {
      this.back();
      this.alert.set('Import complete. Added ' + preview.items.length + ' item(s) and ' + preview.folders.length + ' folder(s).');
    });
  }

  previewBackup({file, password}: {file: string; password: string}) {
    const storage = this.storage;
    if (!this.profile || !storage?.persistent || !this.files().includes(file) ||
        this.screen() !== 'import' || this.importFormat() !== 'bitwardenjson' || this.busy() || this.preview()) return;
    this.transact(async () => {
      if (this.destroyed || this.profile === undefined || this.importFormat() !== 'bitwardenjson') return;
      const value = readProtectedExport(storage.backup(file), password);
      this.preview.set(prepareBackup(value, this.folders()));
      this.importFile.set(file);
    }, 'Unable to open this export. Check the export password, file and supported format.');
  }

  openExport() {
    if (this.profile && this.storage?.persistent) this.verify(() => this.screen.set('export'));
  }

  exportBackup({password, active, saved}: ExportRequest) {
    const profile = this.profile;
    const storage = this.storage;
    if (!profile || !storage?.persistent || this.screen() !== 'export' || this.exported() || this.busy()) return;
    const partial = this.allowPartial();
    if (!active() || !this.exportCounts().included || (!partial && this.exportCounts().excluded)) return;
    this.transact(async () => {
      const current = () => !this.destroyed && this.profile === profile && this.screen() === 'export';
      try {
        const encrypted = await profile.exportEncrypted(password, partial);
        if (!current()) return;
        // A final toggle can arrive between submission and the disabled frame.
        // Do not write if the dialog went away or consent was withdrawn.
        if (!active() || this.allowPartial() !== partial) {
          this.back();
          this.alert.set('Export cancelled. No file was written.');
          return;
        }
        saved(storage.exportFile(newId(), encrypted));
      } catch (error) {
        // Treat a failed attempt as consuming the profile confirmation.
        if (current()) this.back();
        throw error;
      }
    }, 'Export failed. Check the data, supported format, limits and private test directory.');
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.configRequest?.abort();
    this.pins.clear();
    this.recent.set([]);
    this.connecting?.abort();
    if (this.profile instanceof ServerAccount) this.profile.cancel();
    if (!this.busy()) this.profile?.dispose();
    this.end();
    console.log('closed');
  }

  show(scope: Scope) {
    this.scope.set(scope);
    this.filterOwner('');
    this.folderId.set('');
    this.type.set(null);
    this.search('');
    this.back();
  }

  back() {
    this.clearTask();
    this.folderOffset.set(0);
    this.selected.set(null);
    this.editingFolder.set('');
    this.folderName.set('');
    this.screen.set('list');
  }

  search(query: string) {
    this.query.set(query);
    this.page.set(0);
  }

  focusSearch() { this.searchInput()?.nativeElement.focus(); }

  filterType(value: string) {
    this.type.set(this.types.find(t => String(t) === value) ?? null);
    this.page.set(0);
  }

  selectFolder(id: string) {
    this.folderId.set(id);
    this.page.set(0);
  }

  edit(item: VaultItem) {
    const open = () => {
      this.selected.set(item);
      this.screen.set('edit');
    };
    if (item.reprompt) this.verify(open);
    else open();
  }

  private copyAllowed() {
    const profile = this.profile;
    if (!(profile instanceof ServerAccount) || profile.canCopy) return true;
    if (profile.mustLock) this.lock();
    else this.alert.set('Sync before copying. The last server change is unconfirmed.');
    return false;
  }

  beginCopy(item: VaultItem, field?: CopyField) {
    if (this.destroyed || this.screen() !== 'list' || this.busy() || this.switchMenu() ||
        item.deleted || !this.visible().includes(item) || !this.copyAllowed()) return;
    const options = copyOptions(item);
    if (!options.some(option => option.enabled && (!field || option.field === field))) return;
    this.alert.set('');
    if (field && this.clipboardAllowed) { this.requestWrite(item.id, field); return; }
    this.copyRequest.set({ id: item.id, field });
    this.screen.set('copy');
  }

  copySavedField(field: CopyField) {
    this.copyFromEditor(field, false);
  }

  private copyFromEditor(field: CopyField, confirmed: boolean) {
    if (this.destroyed || !this.editorCopyFields().includes(field) || !this.copyAllowed()) return;
    // edit() verifies the password before mounting a protected record.
    // Only that same saved instance can be used here, never the mutable draft.
    const item = this.selected()!;
    this.activity();
    this.alert.set('');
    if (confirmed || this.clipboardAllowed) this.writeField(item, field);
    else this.copyRequest.set({ id: item.id, field });
  }

  cancelCopy() {
    if (this.screen() === 'edit') this.clearCopy();
    else if (this.screen() === 'copy') this.back();
  }

  copyField(field: CopyField) {
    const request = this.copyRequest();
    if (this.destroyed || this.busy() || !request ||
        !this.copyMenu()?.options.some(option => option.field === field)) return;
    if (this.screen() === 'edit') {
      this.clearCopy();
      if (request.id === this.selected()?.id && request.field === field) this.copyFromEditor(field, true);
      return;
    }
    if (this.screen() !== 'copy') return;
    this.back();
    this.requestWrite(request.id, field);
  }

  private writeField(item: VaultItem, field: CopyField) {
    try {
      this.clipboard.writeText(copyValue(item, field));
      this.clipboardAllowed = true;
      this.alert.set('Copied to the system clipboard. It is not cleared automatically.');
    } catch { this.alert.set('Could not copy this field.'); }
  }

  private requestWrite(id: string, field: CopyField) {
    const item = this.visible().find(row => row.id === id);
    if (!item || item.deleted) return;
    const profile = this.profile;
    const revision = item.revisionDate;
    const write = () => {
      if (this.destroyed || this.busy() || this.switchMenu() || this.screen() !== 'list' ||
          this.profile !== profile) return;
      if (!this.copyAllowed()) return;
      const current = this.visible().find(row => row.id === id);
      if (!current || current.revisionDate !== revision || current.deleted) return;
      this.writeField(current, field);
    };
    if (needsConfirmation(item, field)) this.verify(write);
    else write();
  }

  escape() {
    if (this.screen() === 'authenticator' || this.screen() === 'device') { this.completeChallenge(null); return; }
    if (this.busy()) return;
    if (this.switchMenu()) { this.switchMenu.set(null); return; }
    switch (this.screen()) {
      case 'start': break;
      case 'signup': case 'account': case 'receive': this.end(); break;
      case 'send':
        if (this.displayedLink()) this.displayedLink.set('');
        else this.back();
        break;
      case 'hint': case 'expired': this.returnToLogin(); break;
      case 'list': this.search(''); break;
      case 'passkeys':
        if (this.passkeyPrompt()) this.passkeyPrompt()?.cancel();
        else this.back();
        break;
      case 'connection': this.connectionPrompt()?.respond(false); break;
      case 'ssh-request': this.sshPrompt()?.respond(false); break;
      case 'change-password': this.closePasswordChange(false); break;
      case 'import':
        if (this.server() && this.preview()) this.backToFile();
        else if (this.importFormat()) this.openImport();
        else this.back();
        break;
      case 'edit':
        if (this.copyRequest()) this.clearCopy();
        break; // The editor handles its nested generator and tabs.
      default: this.back();
    }
  }

  generated(key: 'username' | 'password', value: string) {
    this.create(CipherType.Login, { [key]: value });
  }

  create(type: CipherType, fields: Record<string, string> = {}) {
    if (!this.canCreate()) {
      this.alert.set(this.chooseOwner());
      return;
    }
    const item = newItem(type);
    if (this.owner() && this.owner() !== MY_VAULT) {
      item.organizationId = this.owner();
      item.collectionIds = [this.myItemsId() || this.sharedId() || this.teamFolders()[0].id];
    }
    item.fields = fields;
    if (this.folderId() && this.folderId() !== NO_FOLDER) item.folderId = this.folderId();
    item.favorite = this.scope() === 'Favorites';
    this.edit(item);
  }

  save(item: VaultItem) {
    if (!item.organizationId && this.managed()) return;
    if (item.id) {
      const items = this.items().map(current => current.id === item.id ? recordChanges(current, item) : current);
      this.change({ items }, () => this.back());
    } else {
      this.change({ items: [...this.items(), { ...item, id: newId() }] }, () => {
        if (item.organizationId && item.collectionIds?.length) {
          this.openShared({organizationId: item.organizationId, collectionId: item.collectionIds[0]});
        } else this.show('All items');
      });
    }
  }

  move(item: VaultItem, changes: Partial<Pick<VaultItem, 'deleted' | 'archived' | 'favorite'>>) {
    if (!item.organizationId && this.managed()) {
      this.change({ items: this.items().map(current => current === item ? { ...current, ...changes } : current) },
        () => this.back());
      return;
    }
    this.save({ ...item, ...changes });
  }

  remove(item: VaultItem) {
    if (!item.deleted && !this.prefs().confirmTrash) {
      this.move(item, { deleted: true });
      return;
    }
    this.selected.set(item);
    this.screen.set('confirm');
  }

  confirm(item: VaultItem) {
    if (item.deleted) {
      this.change({ items: this.items().filter(current => current.id !== item.id) }, () => this.back());
    } else {
      this.move(item, { deleted: true });
    }
  }

  savePreferences({ quickCopy, language, ...prefs }: Preferences & { quickCopy: boolean; language: LanguageChoice }) {
    if (this.destroyed || this.busy() || this.screen() !== 'settings') return;
    const current = this.prefs();
    const apply = () => {
      this.quickCopy.set(quickCopy);
      this.language.choice.set(language);
      if (prefs.pageSize !== current.pageSize) this.page.set(0);
      this.back();
      this.activity();
    };
    // A window-only change must not re-encrypt the vault or trigger sync.
    // For a mixed draft, wait for the profile write to succeed first.
    if (prefs.pageSize === current.pageSize && prefs.showUsername === current.showUsername &&
        prefs.lockMinutes === current.lockMinutes && prefs.confirmTrash === current.confirmTrash) {
      apply();
    } else this.change({ prefs }, apply);
  }

  applyBulk(change: BulkChange) {
    const matches = this.results();
    this.change({ items: changeItems(this.items(), matches, change) }, () => {
      this.page.set(0);
      this.back();
    });
  }

  readonly canSaveFolder = computed(() => {
    const name = this.folderName().trim().toLowerCase();
    return validFolderName(this.folderName().trim()) && !this.folders().some(folder =>
      folder.id !== this.editingFolder() && folder.name.toLowerCase() === name);
  });

  saveFolder() {
    if (!this.canSaveFolder()) return;
    const name = this.folderName().trim();
    const id = this.editingFolder();
    const entry = { id: id || newId(), name, revisionDate: new Date().toISOString() };
    const folders = id ? this.folders().map(folder => folder.id === id ? entry : folder)
      : [...this.folders(), entry];
    this.change({ folders }, () => {
      if (!id) this.folderOffset.set(6 * Math.floor((folders.length - 1) / 6));
      this.editingFolder.set('');
      this.folderName.set('');
    });
  }

  removeFolder(id: string) {
    const folders = this.folders().filter(folder => folder.id !== id);
    const items = this.items().map(item => item.folderId === id ? { ...item, folderId: null } : item);
    this.change({ folders, items }, () => {
      if (this.folderOffset() && !this.folderRows().length) this.folderOffset.update(start => start - 6);
      if (this.folderId() === id) this.selectFolder('');
      if (this.editingFolder() === id) {
        this.editingFolder.set('');
        this.folderName.set('');
      }
    });
  }
}
