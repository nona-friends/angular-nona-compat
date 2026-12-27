import { readFileSync } from 'node:fs';

// Static links into this checkout. Require an unambiguous anchor so that
// moving a test changes the line number and deleting it invalidates the map.
const lines = new Map();
function link(file, anchor) {
  if (!lines.has(file)) {
    lines.set(file, readFileSync(new URL('../../' + file, import.meta.url), 'utf8').split(/\r?\n/));
  }
  const hits = lines.get(file).flatMap((line, index) => line.includes(anchor) ? [index + 1] : []);
  if (hits.length !== 1) throw Error('Review coverage anchor in ' + file + ' for ' + anchor);
  return file + '#L' + hits[0];
}
const source = (file, anchor) => link('consumer/bitwarden/src/' + file, anchor);
const vault = anchor => source('vault.ts', anchor);
const logical = anchor => link('consumer/bitwarden/test.mjs', anchor);
const profile = anchor => link('consumer/bitwarden/profile.test.mjs', anchor);
const copy = anchor => link('consumer/bitwarden/copy.test.mjs', anchor);
const pin = anchor => link('consumer/bitwarden/pin.test.mjs', anchor);
const server = anchor => link('consumer/bitwarden/server.test.mjs', anchor);
const sharing = anchor => link('consumer/bitwarden/sharing.test.mjs', anchor);
const myItems = anchor => link('consumer/bitwarden/my-items.test.mjs', anchor);
const destination = anchor => link('consumer/bitwarden/server-import.test.mjs', anchor);
const gtk = anchor => link('ci/bitwarden-desktop.py', anchor);
const remoteGtk = anchor => link('ci/bitwarden_desktop_remote.py', anchor);

function partial(scope, gap, code, logicalTests, gtkX11 = []) {
  return { status: 'partial', relationship: 'functional-analogue', scope, gap,
    code, tests: { logical: logicalTests, gtkX11 } };
}
function missing(gap) {
  return { status: 'missing', relationship: 'none', scope: null, gap,
    code: [], tests: { logical: [], gtkX11: [] } };
}

function scenarioMap() {
  return {
    'desktop.workspace': partial(
      'Open a native window, start a sample session and switch local screens.',
      'Electron lifecycle, Angular Router, IPC, menus and operating system integrations.',
      [source('open.ts', 'export async function openDesktop'), vault('export class VaultDesktop')],
      [logical("await control('f')")], [gtk('click("Start sample session")')]),
    'profile.lock': partial(
      'Lock an offline profile or isolated server session. Reopen with a test password or local session PIN.',
      'Offline server unlock, PIN before first unlock, biometrics and remote unlock methods.',
      [vault('  lock(expired = false)'), source('profile.ts', 'static async open(')],
      [profile('const unlock = async value'), pin("await ui.click('Use PIN')"), server('assert.ok(aborted)')],
      [gtk('click("x11fixture")'), gtk('Verified local switch, lock and removal from the menu'), remoteGtk('def lock():')]),
    'vault.list': partial(
      'Browse, search, edit and copy fields with per-field reprompt. Offline bulk operations, manual V2 sync and revision polling on the test server.',
      'Conditional clipboard clearing, incremental updates, push notifications, reconnect and full Desktop scheduling, server bulk actions, policy, attachments and full table interaction.',
      [vault('readonly results = computed('), source('search.ts', 'export function compileSearch('),
        source('editor.ts', 'export class ItemEditorComponent'), vault('  applyBulk('),
        source('server.ts', 'async sync(prefs:'), source('remote-data.ts', 'export function parseSync('),
        vault('private scheduleSync('), source('server.ts', 'async needsRefresh('),
        source('copy.ts', 'export class CopyButtons'), vault('  private requestWrite('),
        source('open.ts', 'const copyKeys:'), vault('  readonly editorCopyFields = computed')],
      [logical("await click('A to Z')"), link('consumer/bitwarden/search.test.mjs', 'const search = async (text'),
        profile('new Set(snapshot.map(item => item.type)).size'), server('const writes = count('),
        link('consumer/bitwarden/background-sync.test.mjs', 'PASS revision checks, remote trash'),
        copy('export async function exerciseCopy('), copy('export async function exerciseProtectedCopy('),
        copy('export async function exerciseCopyShortcuts('),
        copy('export async function exerciseTeamCode('),
        server('PASS copy unavailable until a lost write reply has been reconciled'),
        link('ci/bitwarden-revision.test.py', 'def test_epoch_milliseconds_and_stable_reads(')],
      [gtk('Verified protected AT-SPI PASSWORD_TEXT role'), gtk('check_filtered("Календарь")'), remoteGtk('click("Sync now")'),
        gtk('Verified X11 wheel scrolling and Ctrl+F search recovery in a small window'),
        gtk('Verified vault copy on private X11'),
        gtk('Verified native Ctrl+U copies the saved username and retains the draft')]),
    'vault.scopes': partial(
      'Show favorites, personal archive and trash. Filter by personal vault or a test team.',
      'Vault ID navigation, multiple selections and saved filter restoration.',
      [vault('  show(scope: Scope)'), vault('  filterOwner(id: string)')],
      [logical("await click('Archive item')"), logical("await click('Restore')"),
        sharing("await select('Vault', 'All vaults')")]),
    'folders.manage': partial(
      'Create, rename and remove personal folders.',
      'Full folder hierarchy and Desktop navigation.',
      [vault('  saveFolder()'), vault('  removeFolder(id: string)')],
      [logical("await click('Folders')"), logical("await click('Remove folder')"), server("await click('Save folder')")]),
    'folders.filter': partial(
      'Select a folder in the personal vault and create an item there.',
      'Folder deep links and route scope restoration.',
      [vault('  selectFolder(id: string)'), source('vault.html', "label('Filter by folder')")],
      [logical("await click('Test native note')")]),
    'settings.search': partial(
      'Search a local settings list with the upstream search function.',
      'Localized settings catalogue and account restrictions.',
      [source('settings.ts', '? searchSettings('), source('settings.ts', 'this.state.entries()')],
      [logical("await input('Search settings', 'LoCK minutes')")]),
    'settings.timeout': partial(
      'Configure inactivity timeout and lock an offline profile or end a sample session.',
      'Unlock methods, policy-enforced timeouts and configurable timeout actions.',
      [source('upstream/settings/security/security-settings.sections.ts', "id: 'lockMinutes'"), vault('this.timeout = setTimeout(')],
      [logical("await input('Search settings', 'LoCK minutes')"), profile('const idle = ui.idle()')]),
    'tools.generator': partial(
      'Generate credentials from the vault or editor, including email aliases. Apply the result or review, copy and clear masked history.',
      'Account policies, third-party alias services and durable history for service accounts.',
      [source('generator.ts', 'export class GeneratorComponent'), vault("  generated(key: 'username'"),
        source('generator-alias.ts', 'new EmailCalculator('), source('generator-history.ts', 'export class HistorySession'),
        source('generator-history-view.ts', 'export class GeneratorHistoryView')],
      [logical("await control('g')"), logical("await click('Use passphrase')"),
        link('consumer/bitwarden/generator-alias.test.mjs', 'export async function exerciseGeneratorAliases('),
        link('consumer/bitwarden/generator-history.test.mjs', 'export async function exerciseGeneratorHistory('),
        link('consumer/bitwarden/server.test.mjs', 'PASS generator history stays in this isolated service session')],
      [gtk('click("Use password")'), gtk('def check_generator_history():')]),
    'tools.export': partial(
      'Export supported personal records to password-protected JSON with count and identity checks.',
      'Other formats, organization exports, archive status and the three item types omitted by the SDK.',
      [vault('  exportBackup('), source('export-dialog.ts', 'readonly dialog = ExportDesktopComponent'),
        source('export-form.ts', 'export class ExportComponent'), source('profile.ts', 'async exportEncrypted('),
        source('protected-export.ts', 'export function verifyContents(')],
      [profile("await ui.click('Export')"), destination("await dispatch('password', 'Confirm file password', 'activate'")],
      [gtk('click("Export")')]),
    'import.csv': partial(
      'Preview and append synthetic CSV data or restore five types from an encrypted SDK export.',
      'Other formats and KDF settings, vendor integrations, production servers and route-specific validation.',
      [source('csv-import.ts', 'export function prepareCsv('), vault('  previewImport(file:'), vault('  importBackup()'),
        source('backup-data.ts', 'export function prepareBackup('), vault('  previewBackup(')],
      [link('consumer/bitwarden/csv.test.mjs', 'const { items, folders } = prepare('),
        profile("await ui.click('Confirm import')"), profile("await ui.click('Confirm restore')"),
        link('consumer/bitwarden/backup-data.test.mjs', 'export function exerciseBackupData(')],
      [gtk('click("Preview import")'), gtk('click("Confirm import")'), gtk('click("Confirm restore")')]),
    'routing.guard': missing('Angular route guards, redirects and wrapper routes.'),
    'routing.layout': partial(
      'Use the pinned anonymous layout template for login, signup, hint, lock, new device, Authenticator and timeout.',
      'Native slot projection with isolated test services. Router, browser navigation, artwork and responsive CSS are absent.',
      [source('auth-layout.ts', "templateUrl: './upstream/components/anon-layout/anon-layout.component.html'"),
        vault('  readonly authPage = computed<'), source('vault.html', 'slot="environment-selector"')],
      [link('consumer/bitwarden/auth-layout.test.mjs', 'export function authLayout('),
        server("layout.check('lock', 'Your vault is locked')")],
      [remoteGtk('find("Log in to Bitwarden", pyatspi.ROLE_HEADING'), remoteGtk('find("Your vault is locked", pyatspi.ROLE_HEADING')]),
    'auth.timeout': partial(
      'Clear the isolated account at token expiry, explain the expired session and return to sign-in.',
      'Router, refresh tokens and other authentication methods.',
      [source('auth-help.ts', 'export class AuthenticationTimeout'), vault('this.sessionDeadline = setTimeout(')],
      [server("await click('Return to sign in')")]),
    'auth.deviceVerification': partial(
      'Use the upstream Reactive Forms template to verify a test device, resend a code and continue to optional Authenticator.',
      'No mail delivery, automatic submission on paste, long-lived trust or production device verification.',
      [source('device-verification.ts', 'export class NewDeviceVerificationComponent'),
        source('two-factor.ts', 'new IdentityDeviceVerificationResponse('), vault('  resendDeviceCode()')],
      [link('consumer/bitwarden/device-verification.test.mjs', 'export function deviceVerificationTest('),
        link('ci/bitwarden-device.test.py', 'class NewDeviceTest(')],
      [remoteGtk('click("Resend code")'), remoteGtk('click("Continue logging in")'), gtk('def check_forms():')]),
    'auth.signup': partial(
      'Complete a synthetic password registration on the isolated server with SDK V2 account keys.',
      'Email verification, invites, policy checks and production sign-in.',
      [source('server.ts', 'await registration.post_keys_for_user_password_registration('),
        source('server.ts', 'email_verification_token: ticket.token')],
      [server("await click('Register and sign in')")], [remoteGtk('click("Register and sign in")')]),
    'auth.login': partial(
      'Password prelogin, SDK sign-in and unlock, explicit sync and sign-in after lock.',
      'Production providers, offline session, token refresh and additional decryption methods.',
      [source('server.ts', '() => login.login_via_password('), source('server.ts', 'await crypto.initialize_user_crypto(')],
      [server('new Set(vault.items().map(row => row.type)).size')], [remoteGtk('def sign_in():')]),
    'auth.start': partial(
      'Submit the upstream registration request and continue only on a local one-time ticket.',
      'Email delivery, full name, region selection, marketing preferences and organization invitations.',
      [source('registration.ts', 'new RegisterSendVerificationEmailRequest('), vault('  beginRegistration(')],
      [server("await click('Continue registration')"), server("await click('Change registration alias')"),
        link('ci/bitwarden-hint.test.py', 'def test_expired_verification_and_retry(')],
      [remoteGtk('click("Change registration alias")')]),
    'auth.startSecondary': partial(
      'Go directly to sign-in from signup, keeping a valid synthetic alias.',
      'Routed secondary outlet and production account options.',
      [source('vault.html', 'Already registered? Sign in'), vault('  registrationLogin(')],
      [server("await click('Already registered? Sign in')")], [remoteGtk('click("Already registered? Sign in")')]),
    'auth.loginSecondary': partial(
      'Read anonymous server settings and offer signup from login only when local registration is allowed.',
      'The isolated services exclude mail-based registration and cloud policies.',
      [source('registration.ts', 'new ConfigApiService('), source('registration.ts', 'new DefaultServerSettingsService('),
        source('vault.html', 'Create test account')],
      [server("await click('Create test account')"), link('ci/bitwarden-hint.test.py', 'def test_config_before_and_after_registration(')],
      [remoteGtk('click("Create test account")')]),
    'auth.options': missing('Decryption method selection after login.'),
    'auth.environment': partial(
      'Choose between two loopback fixtures before login or requesting a password hint and reload signup policy.',
      'No cloud region, arbitrary host, editing service URLs or persistent environment choice.',
      [source('environment.ts', 'export class EnvironmentSelectorComponent'), vault('  changeEnvironment('),
        link('consumer/bitwarden/sdk/http.js', 'export function selectTestOrigin(')],
      [link('consumer/bitwarden/environment.test.mjs', 'async function exercise(first, second)'),
        link('consumer/bitwarden/sdk/http.test.mjs', 'async function isolatedOrigins()')],
      [remoteGtk('def check_environment_switching():'), remoteGtk('def check_registration_destination():')]),
    'auth.otherEnvironments': missing('Environment selection for SSO and login with a device.'),
    'auth.sso': missing('Single sign-on.'),
    'auth.approval': missing('Login by device or administrator approval.'),
    'auth.hint': partial(
      'Request the optional fixed test hint for a synthetic alias, with a generic response and no external delivery.',
      'Production providers, real mail services and free-form hints.',
      [source('auth-help.ts', 'new PasswordHintRequest('), vault('  sendHint(alias:')],
      [server("assert.ok(vault.alert() === unknownNotice"), link('ci/bitwarden-hint.test.py', 'def test_omitted_hint(')],
      [remoteGtk('click("Request hint")')]),
    'auth.mfa': partial(
      'Answer one synthetic Authenticator challenge before the SDK unlocks the isolated account.',
      'No enrollment, live authenticator checks, trusted device, provider choice, recovery or production server.',
      [source('two-factor.ts', 'new IdentityTwoFactorResponse('), source('authenticator.ts', 'export class AuthenticatorComponent'),
        link('consumer/bitwarden/sdk/http.js', 'export async function passwordLogin(')],
      [link('consumer/bitwarden/authenticator.test.mjs', 'await challenge(\'Register and sign in\')'),
        link('ci/bitwarden-authenticator.test.py', 'def test_no_session_before_code_and_no_replay_after_success(')],
      [remoteGtk('click("Continue sign in")')]),
    'auth.password': missing('Set an initial account master password or remove one.'),
    'auth.changePassword': partial(
      'Change an offline test password using the Desktop dialog, compareInputs and SDK user key rewrapping. End the session and require a new unlock.',
      'Server password change, forced resets, hints, breach and strength checks, policies, account recovery and optional key rotation.',
      [source('change-dialog.ts', 'export class VaultChangePassword'), source('change-form.ts', 'export class ChangePasswordComponent'),
        source('profile.ts', '  changePassword(current:'), vault('  changePassword(request:')],
      [link('consumer/bitwarden/change-password.test.mjs', 'PASS local password rewrap'),
        link('consumer/bitwarden/change-password.test.mjs', 'PASS refused write'),
        link('consumer/bitwarden/form.test.mjs', "assert.ok(hasText('All four forms submitted'))")],
      [gtk('def check_master_password_change():'), gtk('find("All four forms submitted"')]),
    'auth.connector': missing('Key Connector domain confirmation.'),
    'auth.switch': partial(
      'Select a recent local profile, lock before switching, add another or forget a menu entry without deleting data.',
      'Concurrent authenticated accounts, remote account switching, biometrics, avatars and persisted recent order.',
      [source('session-profiles.ts', 'export function profileMenu('), vault('  switchProfile('),
        source('switcher.ts', 'export class SwitcherComponent')],
      [link('consumer/bitwarden/switcher.test.mjs', 'export async function exerciseSwitcher(')],
      [gtk('click("Switch to x11fixture")'), gtk('click("Forget otherfixture")')]),
    'auth.projectedHeaders': partial(
      'Open the local switcher from signup, finish, login, hint, timeout or a challenge. Cancel pending sign-in and clear drafts.',
      'Only in-process local aliases. No remote sessions, cross-device switch or simultaneous unlocked profiles.',
      [source('vault.html', 'slot="header-actions"'), vault('  openSwitcher()')],
      [server("assert.equal(find('entry', 'Profile alias').props.text, 'revised-alias')"), server("layout.header('hint'"), server("layout.header('signup'"),
        server("layout.header('finish-signup'"), server("layout.header('authentication-timeout'"),
        link('consumer/bitwarden/device-verification.test.mjs', 'PASS switch account cancels device resend')],
      [remoteGtk('def check_challenge_switch():'), remoteGtk('interrupt("Authenticator code",')]),
    'auth.otherHeaders': missing('Other authentication routes and their account-switcher outlets.'),
    'auth.devices': partial(
      'Open the Desktop device dialog, review successful test sign-ins and remove a confirmed past device from fixture history.',
      'No trusted devices, login approvals, device keys, persistent identities, simultaneous sessions or real revocation.',
      [source('device-dialog.ts', 'export class VaultDevices'), source('device-data.ts', 'export function deviceHistory('),
        source('server.ts', '  async devices('), vault('  loadDevices(')],
      [link('consumer/bitwarden/sessions.test.mjs', 'PASS device history loads on demand'),
        link('consumer/bitwarden/sessions.test.mjs', 'PASS lock cancels a pending device'),
        link('ci/bitwarden-sessions.test.py', 'def test_only_current_lookup_and_past_deactivation(')],
      [remoteGtk('Verified GTK device history and confirmed removal')]),
    'auth.pin': partial(
      'Enroll a session PIN, open an offline profile, return to password and end a session after five failed attempts.',
      'Persistent PIN unlock, server accounts and policy integration.',
      [source('pin-gate.ts', 'export class PinGate'), source('profile.ts', '  enrollPin(pin:'),
        source('profile.ts', '? { pinEnvelope:'), vault('  unlockWithPin(pin:')],
      [pin("await ui.click('Use password')"), pin('for (let remaining = 4;')],
      [gtk('Verified PIN setup, Ctrl+L'), gtk('test_password("Test PIN", pin=pin)'), gtk('Verified password-only unlock')]),
    'autofill.ssh': partial(
      'Generate Ed25519 keys with the SDK. Approve or deny a single in-process test request for a saved personal key.',
      'No live SSH agent, signatures, socket, caller identity verification, remembered authorization or host trust.',
      [source('editor.ts', '  generateSshKey(replace = false)'), vault('  testSshRequest(cipherId:'),
        source('ssh-approval.ts', 'class SshDialog extends SshRequestForm')],
      [link('consumer/bitwarden/ssh-approval.test.mjs', 'PASS SDK key generation and one-shot SSH decisions'),
        profile('await ui.click(\'Test SSH request for \' + sshName)'),
        server('PASS synthetic SSH key persistence across encrypted server sync and sign-in'),
        link('consumer/bitwarden/ssh-generation.test.mjs', 'export async function exerciseSshRestore('),
        server('PASS original and restored SSH key after V2 batch import and new sign-in')],
      [gtk('def check_ssh_request():')]),
    'autofill.fido2': missing('Passkey creation and assertion.'),
    'autofill.passkeyErrors': partial(
      'Compile the Desktop header, page and three denial templates. Dismiss missing, duplicate and restricted domain requests in the sample vault.',
      'No OS requests, credential lookup, exclusion matching, domain policy engine or successful authentication.',
      [source('passkey-dialog.ts', 'export class PasskeyDialog'), source('passkey-request.ts', 'export class PasskeyRequest'),
        link('consumer/bitwarden/passkey-adapter.mjs', 'export function nativePasskeySource(')],
      [link('consumer/bitwarden/passkey.test.mjs', 'export async function exercisePasskeyDialogs(')],
      [gtk('def check_passkey_dialogs():')]),
    'desktop.messaging': partial(
      'Instantiate the original Desktop connection dialog. Resolve one in-process test request on explicit Yes or No.',
      'External messaging hosts, peer identity, browser integration and persistent trust.',
      [source('connection.ts', 'export function inProcessRequest('), vault('  testConnection():')],
      [link('consumer/bitwarden/connection.test.mjs', 'export async function exerciseConnection('),
        profile('PASS connection dismissed on lock, timeout and window close')],
      [gtk('def check_connection_dialog():')]),
    'desktop.navigation': partial(
      'Project local and server actions into the pinned side navigation and header. Preserve list state on collapse.',
      'No Router, tour, linked icons, breadcrumbs, or navigation from active editors.',
      [source('desktop-nav.ts', 'export class DesktopSideNavComponent'), source('desktop-nav.ts', 'export class DesktopHeaderComponent'),
        source('vault.html', '<app-side-nav '), vault('  readonly desktopTitle = computed(')],
      [logical('PASS Desktop navigation and header projection'), profile('PASS offline sidebar switcher projection'),
        server('PASS server list keeps sync and lock')],
      [gtk('click("Hide navigation")'), gtk('click("Show navigation")'), gtk('Verified X11 navigation right edge')]),
    'desktop.avatar': partial(
      'Display initials, background and contrasting text for offline aliases in the local account switcher.',
      'No remote images, custom profile colors, full names or international names beyond the restricted alias alphabet.',
      [source('avatar.ts', 'export class AvatarComponent'), link('consumer/bitwarden/build.mjs', 'function avatarMethod(')],
      [link('consumer/bitwarden/switcher.test.mjs', 'PASS native Desktop initials and contrast across account switch, lock and forget')],
      [gtk('Verified GTK initials for two offline accounts and removal')]),
    'settings.default': partial(
      'Open the first page from the upstream page registry and show Security first in the native navigation.',
      'No browser Router, address history, rollout service or deep linking.',
      [source('settings.ts', 'signal<Section>(SETTINGS_PAGES[0].id)'), source('settings-nav.ts', 'export class SettingsNavComponent')],
      [logical('PASS Desktop settings default Security page and navigation order')],
      [gtk('Verified default Security settings and native navigation')]),
    'settings.layout': partial(
      'Browse General and Security, search across sections and return to the previous results with the draft intact.',
      'Desktop sidebar, route navigation, breadcrumbs and deep links.',
      [source('settings.ts', '  navigate(section:')],
      [logical("await click('Open timeout')"), logical("await click('Back to results')")],
      [gtk('click("General")'), gtk('click("Security")')]),
    'settings.appearance': partial(
      'Choose English or Russian for the window, including settings search, vault navigation and the lock title.',
      'No theme control, operating system language discovery, persistent selection or complete catalog.',
      [source('language.ts', 'class DesktopCatalog extends TranslationService'),
        source('settings.html', "@case ('language')"), vault('this.language.choice.set(language)')],
      [logical('PASS Desktop language draft'), link('consumer/bitwarden/language.test.mjs', 'PASS locale retained across lock and unlock')],
      [gtk('Verified Desktop language selection and retained search across both locales')]),
    'settings.startup': missing('Desktop startup options.'),
    'settings.display': partial(
      'Find, cancel or save the quick copy setting for login and card rows across profiles until application exit.',
      'Persistent global preferences, favicons and full vault display settings.',
      [source('settings.html', "@case ('quickCopy')"), source('copy.ts', 'export function expandedCopy(')],
      [copy("await click('Open quick copy')")],
      [gtk('Verified saved quick copy actions on login rows')]),
    'settings.unlock': partial(
      'Search, enroll, change or disable local PIN unlock behind a password prompt.',
      'Biometric configuration, restart options, policy and server accounts.',
      [vault("  pinSettings(action:"), source('settings.html', "@case ('pin')")],
      [pin("await configure('Change PIN', replacement)"), pin("await ui.click('Disable PIN')")],
      [gtk('test_password("New test PIN", pin=pin)')]),
    'settings.controls': partial(
      'Choose a preset timeout, restore a custom duration and change a boolean preference.',
      'Policy indicators, form control parity and reactive forms integration.',
      [source('settings-controls.ts', 'export class SelectComponent'),
        source('settings-controls.ts', 'export class SettingsSwitchComponent')],
      [logical("await timeout('Custom')"), logical("await dispatch(find('toggle', 'Show usernames')")],
      [gtk('find("Inactivity timeout preset", pyatspi.ROLE_COMBO_BOX)')]),
    'settings.card': partial(
      'Use the pinned Desktop select card and template to project the timeout field, label, hint and validation error.',
      'Browser select and form controls, required-field variants, styling, localization and GTK description announcements.',
      [source('settings.html', 'controlId="timeout-preset"'), source('settings-controls.ts', 'export class ControlCardComponent'),
        link('consumer/bitwarden/build.mjs', 'shared/settings-select-card.component.ts')],
      [logical('PASS Desktop settings select card projection')],
      [gtk('Verified timeout validation in the projected Desktop card')]),
    'import.shell': partial(
      'Two steps for offline profiles and a third destination step on the isolated server. Return to the source or file.',
      'Routed shell, file progress and policy-dependent steps.',
      [source('import-shell.ts', 'export class ImportShellComponent'), vault('  openImport()')],
      [profile("await ui.click('Back to sources')"), profile('assert.equal(ui.client.instance.folderId(), originalFolder)')],
      [gtk('click("Back to sources")'), gtk('wait_text("Search vault", "Private native note")')]),
    'import.source': partial(
      'Filter the pinned Bitwarden file formats and require a visible selection to proceed.',
      'Other providers, IPC, direct imports and browser data.',
      [source('import-shell.ts', 'function formats()'), vault('  selectSource(format:')],
      [profile("await ui.enter('Search sources', 'no match'")],
      [gtk('paste("Search sources", "csv")'), gtk('click("Bitwarden encrypted JSON")')]),
    'import.destination': partial(
      'Import into the test account, an owner-managed folder or My items under the fixture ownership policy. Verify consent and the synced result.',
      'Other accounts, multi-collection import, delegated permissions, other policies and production servers.',
      [source('import-destination.ts', 'export class ImportDestinationComponent'), vault('  importToServer('),
        source('server-import.ts', 'export async function prepareServerImport('), source('server.ts', 'async importBatch(')],
      [destination("await click('Back to file')"), destination("await choose('Bitwarden encrypted JSON')"),
        destination('assert.ok(vault.owner() === team && vault.sharedId() === folder)'),
        destination('setFault(data => { delete data.ciphers.at(-1).folderId })'), myItems('PASS managed CSV destination')],
      [remoteGtk('click_toggle("Confirm sharing imported items")'), remoteGtk('click("Confirm server import")'),
        remoteGtk('open_team_folder(imported=True)')]),
    'vault.myItems': partial(
      'Open one confirmed member’s default user collection, create and filter items, transfer ownership, import and change assignments.',
      'Invitation and offboarding, other policies, administrative access, production servers and multiple managed organizations.',
      [source('remote-data.ts', 'const ownershipData ='), source('server.ts', 'policies.filter_by_type('),
        vault('!matchesMyItems('), source('membership.ts', 'readonly removingMyItems =')],
      [myItems('PASS SDK ownership policy'), myItems('PASS shared plus default'), myItems('PASS relogin and fail-closed')],
      [remoteGtk('def check_my_items():'), remoteGtk('click("Join managed test team")')]),
    'vault.organization': partial(
      'Manage encrypted shared folders as an owner. Browse and create team items and change collection assignments as owner or test member.',
      'Real memberships, delegated permissions, invitations, directory sync and additional policies.',
      [source('shared-folders.ts', 'export class SharedFoldersComponent'), source('sharing.ts', 'function openCollections('),
        source('server.ts', 'await ciphers.update_collection('), vault('  openShared({')],
      [sharing("await click('Save shared folder')"), sharing("await click('Save assignments')"),
        sharing('data.collections[0].hidePasswords = true')],
      [remoteGtk('open_team_folder(create=True)'), remoteGtk('check_text("Notes", "Team notes")')]),
    'vault.share': partial(
      'Require confirmation and transfer a personal item to a test team with the SDK.',
      'Attachments, multi-user access, policies and bulk sharing.',
      [source('membership.ts', 'export class MembershipComponent'), source('server.ts', 'await ciphers.share_cipher(')],
      [sharing("await click('Move to organization')")]),
    'tools.send': partial(
      'Manage isolated text Sends, reveal a local link on request and open it anonymously with the SDK.',
      'File Sends, authenticated recipients, external delivery, deep links and automatic clipboard management.',
      [source('send.ts', 'export class SendComponent'), source('server.ts', '  send(change:'),
        source('send-link.ts', 'client.decrypt_send_access('), source('receive-send.ts', 'export class ReceiveSendComponent')],
      [link('consumer/bitwarden/send.test.mjs', 'export async function exerciseSends('),
        link('consumer/bitwarden/send-link.test.mjs', 'export async function exerciseSendLink('),
        link('ci/bitwarden-send.test.py', 'def test_one_time_projection_and_limit(')],
      [remoteGtk('click("Save Send")'), remoteGtk('Verified isolated Send after locking the owner')]),
  };
}

// Include non-routed dialogs, nested components and every external route target.
// Even reused Desktop components are partial when host controls or behavior differ.
const groups = {
  'desktop.workspace': ['App', 'DesktopLayout'],
  'desktop.navigation': ['DesktopSideNav', 'DesktopHeader'],
  'desktop.avatar': ['Avatar'],
  'desktop.messaging': ['VerifyNativeMessagingDialog'],
  'profile.lock': ['Lock'],
  'vault.list': ['Vault', 'VaultListTable'],
  'folders.manage': ['MyFolders'],
  'vault.organization': ['SharedFolders', 'AssignCollectionsDesktop'],
  'vault.share': ['ShareItemDesktop'],
  'tools.generator': ['CredentialGenerator', 'CredentialGeneratorDialog'],
  'tools.export': ['ExportDesktop'],
  'tools.send': ['Send', 'SendFiltersNav'],
  'import.csv': ['ImportDesktop', 'ImportControlsDesktop'],
  'import.shell': ['ImportShellDesktop'],
  'import.source': ['ImportSourceSelectDesktop'],
  'import.destination': ['ImportDestinationDesktop'],
  'settings.search': ['SettingsSearch'],
  'settings.timeout': ['SettingsDialog', 'SettingsPage', 'SessionTimeoutSettingsSection'],
  'settings.appearance': ['AppearanceSettingsSection'],
  'settings.startup': ['StartupSettingsSection'],
  'settings.display': ['VaultDisplaySettingsSection'],
  'settings.layout': ['SettingsNav', 'SettingsLayout'],
  'settings.controls': ['SettingsSelect', 'SettingsSwitch'],
  'settings.card': ['SettingsSelectCard'],
  'settings.unlock': ['UnlockSettingsSection'],
  'routing.layout': ['AnonLayoutWrapper'],
  'auth.timeout': ['AuthenticationTimeout'],
  'auth.deviceVerification': ['NewDeviceVerification'],
  'auth.start': ['RegistrationStart'],
  'auth.startSecondary': ['RegistrationStartSecondary'],
  'auth.signup': ['RegistrationFinish'],
  'auth.login': ['Login'],
  'auth.loginSecondary': ['LoginSecondaryContent'],
  'auth.options': ['LoginDecryptionOptions'],
  'auth.environment': ['EnvironmentSelector'],
  'auth.sso': ['Sso'],
  'auth.approval': ['LoginViaAuthRequest'],
  'auth.hint': ['PasswordHint'],
  'auth.mfa': ['TwoFactorAuth'],
  'auth.password': ['SetInitialPassword', 'RemovePassword'],
  'auth.changePassword': ['ChangePassword', 'ChangePasswordDialog'],
  'auth.connector': ['ConfirmKeyConnectorDomain'],
  'auth.switch': ['AccountSwitcherV2'],
  'auth.devices': ['DeviceManagementDialog'],
  'auth.pin': ['SetPin'],
  'autofill.ssh': ['ApproveSshRequest'],
  'autofill.fido2': ['Fido2Create', 'Fido2Vault'],
  'autofill.passkeyErrors': ['Fido2CredentialNotFound', 'Fido2ExcludedCiphers', 'Fido2ModalHeader',
    'Fido2ModalPage', 'Fido2RpIdNotAllowed'],
};

// Each path can represent multiple outlets or wrappers. A shared component
// can implement distinct scenarios, including unsupported organization scopes.
function routeRules(byComponent) {
  const rules = new Map();
  function add(path, name, scenario, outlet = 'primary', lazy = false) {
    const component = name ? name + 'Component' : null;
    const key = routeKey({ path, component, outlet, lazy });
    if (rules.has(key)) throw Error('Duplicate route rule ' + key);
    rules.set(key, scenario ?? byComponent.get(component));
  }
  function account(path, name, secondary, environment = false, wrapper = false) {
    if (wrapper) add(path, 'AnonLayoutWrapper', 'routing.layout');
    else add(path, null, 'routing.guard');
    add(path, name);
    if (secondary) add(path, secondary, undefined, 'secondary');
    if (environment) add(path, 'EnvironmentSelector',
      path === '/login' || path === '/hint' ? 'auth.environment' : 'auth.otherEnvironments', 'environment-selector');
    const projected = ['/signup', '/finish-signup', '/login', '/hint', '/authentication-timeout',
      '/device-verification', '/2fa'].includes(path);
    add(path, 'AccountSwitcherV2', path === '/lock' ? 'auth.switch' :
      projected ? 'auth.projectedHeaders' : 'auth.otherHeaders', 'header-actions');
  }
  add('/', null, 'routing.guard');
  add('/', 'AnonLayoutWrapper');
  account('/authentication-timeout', 'AuthenticationTimeout', null, false, true);
  account('/device-verification', 'NewDeviceVerification', null, false, true);
  add('/fido2-assertion', 'Fido2Vault');
  add('/fido2-creation', 'Fido2Create');
  add('/fido2-excluded', 'Fido2ExcludedCiphers');
  add('/fido2-credential-not-found', 'Fido2CredentialNotFound');
  add('/fido2-rp-id-not-allowed', 'Fido2RpIdNotAllowed');
  account('/signup', 'RegistrationStart', 'RegistrationStartSecondary');
  account('/finish-signup', 'RegistrationFinish');
  account('/login', 'Login', 'LoginSecondaryContent', true);
  account('/login-initiated', 'LoginDecryptionOptions');
  account('/sso', 'Sso', null, true);
  account('/login-with-device', 'LoginViaAuthRequest', null, true);
  account('/admin-approval-requested', 'LoginViaAuthRequest');
  account('/hint', 'PasswordHint', null, true);
  account('/lock', 'Lock');
  account('/2fa', 'TwoFactorAuth');
  account('/set-initial-password', 'SetInitialPassword');
  account('/change-password', 'ChangePassword');
  account('/remove-password', 'RemovePassword');
  account('/confirm-key-connector-domain', 'ConfirmKeyConnectorDomain');
  add('/', 'DesktopLayout');
  add('/vault', null, 'routing.guard');
  add('/vault', 'Vault');
  add('/vault/:vaultId', 'Vault', 'vault.scopes');
  add('/vault/:vaultId/my-items', 'Vault', 'vault.myItems');
  add('/vault/:vaultId/shared-folders', 'SharedFolders');
  add('/vault/:vaultId/shared-folders/:collectionId', 'Vault', 'vault.organization');
  add('/folders', 'MyFolders');
  add('/folders/:folderId', 'Vault', 'folders.filter');
  add('/send', 'Send');
  add('/settings', 'SettingsLayout');
  add('/settings', null, 'settings.default');
  add('/settings/security', 'SettingsPage', 'settings.timeout');
  add('/settings/general', 'SettingsPage', 'settings.display');
  add('/import', 'ImportShellDesktop');
  add('/import', 'ImportSourceSelectDesktop', undefined, 'primary', true);
  add('/import/:importType', 'ImportControlsDesktop', undefined, 'primary', true);
  add('/import/:importType/destination', 'ImportDestinationDesktop', undefined, 'primary', true);
  return rules;
}

function routeKey(route) {
  return JSON.stringify([route.path, route.outlet, route.component ?? null, !!route.lazy]);
}

function counts(rows) {
  const partial = rows.filter(row => row.status === 'partial').length;
  return { total: rows.length, partial, missing: rows.length - partial };
}

export function buildCoverage(routes, componentPaths) {
  const scenarios = scenarioMap();
  const used = new Set();
  function mapping(scenario) {
    if (!Object.hasOwn(scenarios, scenario)) throw Error('Missing coverage scenario ' + scenario);
    used.add(scenario);
    return { scenario, status: scenarios[scenario].status };
  }
  const byComponent = new Map();
  for (const [scenario, names] of Object.entries(groups)) {
    for (const short of names) {
      const name = short + 'Component';
      if (!componentPaths.has(name) || byComponent.has(name)) throw Error('Review component rule ' + name);
      byComponent.set(name, scenario);
    }
  }
  const components = [...componentPaths].map(([name, file]) => {
    if (!byComponent.has(name)) throw Error('Unmapped component ' + name);
    const origin = file.startsWith('apps/desktop/') ? 'desktop' : 'external';
    return { name, file, origin, ...mapping(byComponent.get(name)) };
  });
  const rules = routeRules(byComponent);
  const mapped = routes.map((route, routeIndex) => {
    const key = routeKey(route);
    if (!rules.has(key)) throw Error('Unmapped or repeated route ' + key);
    const scenario = rules.get(key);
    rules.delete(key);
    return { routeIndex, path: route.path, outlet: route.outlet, component: route.component ?? null,
      redirectTo: route.redirectTo, lazy: !!route.lazy, ...mapping(scenario) };
  });
  if (rules.size) throw Error('Stale route rule ' + rules.keys().next().value);
  for (const key of Object.keys(scenarios)) {
    if (!used.has(key)) throw Error('Unused coverage scenario ' + key);
  }
  return {
    schemaVersion: 1,
    evidence: 'Static functional comparison only. Partial means a local analogue. No upstream component port, router parity or test outcome is inferred.',
    references: 'Paths are relative to the compat repository. Test links locate definitions only. GTK links are X11 scenarios. routeIndex is zero-based in the original routes array.',
    counts: {
      routes: counts(mapped), lazyRoutes: counts(mapped.filter(row => row.lazy)),
      desktopComponents: counts(components.filter(row => row.origin === 'desktop')),
      externalRouteComponents: counts(components.filter(row => row.origin === 'external')),
    },
    scenarios, routes: mapped, components,
  };
}
