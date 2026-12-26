import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, signal, untracked } from '@angular/core';
import { CipherType } from '@bitwarden/common/vault/enums';
import { matchesFavorite, matchesFolder, matchesType, NO_FOLDER } from '@bitwarden/vault/utils/vault-filter-predicates';
import { VaultRemountOnDirective } from '@bitwarden/vault/directives/remount-on.directive';
import { PageComponent } from '@bitwarden/components/layout/page.component';
import { ItemGroupComponent } from '@bitwarden/components/item/item-group.component';
import { CardContentComponent } from '@bitwarden/components/card/card-content.component';
import { EllipsisPipe } from '@bitwarden/angular/ellipsis.pipe';
import { PluralizePipe } from '@bitwarden/angular/pluralize.pipe';
import { newItem, recordChanges, sampleVault, type VaultItem, type Folder } from './model.js';
import { ItemEditorComponent } from './editor.js';
import { BulkComponent, type BulkChange, changeItems } from './bulk.js';
import { SettingsComponent, type Preferences } from './settings.js';
import { ProfileStorage } from './storage.js';
import { LocalProfile, type VaultData } from './profile.js';
import { AccountGate, type Credentials } from './account.js';
import { newId } from './sdk.js';

type Screen = 'start' | 'account' | 'list' | 'create' | 'edit' | 'settings' | 'folders' | 'confirm' | 'bulk' | 'export';
type Scope = 'All items' | 'Favorites' | 'Archive' | 'Trash';
const defaults: Preferences = { pageSize: 5, showUsername: true, lockMinutes: 5, confirmTrash: true };

@Component({
  standalone: true,
  selector: 'vault-desktop',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  imports: [PageComponent, ItemGroupComponent, CardContentComponent, VaultRemountOnDirective,
    EllipsisPipe, PluralizePipe, ItemEditorComponent, SettingsComponent, BulkComponent, AccountGate],
  templateUrl: './vault.html',
})
export class VaultDesktop {
  readonly screen = signal<Screen>('start');
  readonly folders = signal<Folder[]>([]);
  readonly items = signal<VaultItem[]>([]);
  readonly prefs = signal<Preferences>(defaults);
  readonly alias = signal('');
  readonly accounts = signal<string[]>([]);
  readonly alert = signal('');
  readonly busy = signal(false);
  readonly exported = signal('');
  // SDK I/O must not hold Angular stability open. The locked scene has to
  // render even if an earlier save or the SDK key teardown is still pending.
  private pending: Promise<void> = Promise.resolve();
  private generation = 0;
  private profile?: LocalProfile;
  private destroyed = false;
  storage?: ProfileStorage;
  readonly selected = signal<VaultItem | null>(null);
  readonly scopes: Scope[] = ['All items', 'Favorites', 'Archive', 'Trash'];
  readonly scope = signal<Scope>('All items');
  readonly query = signal('');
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
  readonly typeLabels: Record<CipherType, string> = {
    [CipherType.Login]: 'Login', [CipherType.SecureNote]: 'Secure note', [CipherType.Card]: 'Card',
    [CipherType.Identity]: 'Identity', [CipherType.SshKey]: 'SSH key', [CipherType.BankAccount]: 'Bank account',
    [CipherType.DriversLicense]: 'Driver’s license', [CipherType.Passport]: 'Passport',
  };
  private timeout?: ReturnType<typeof setTimeout>;

  readonly results = computed(() => {
    const scope = this.scope();
    const terms = this.query().trim().toLowerCase().split(/\s+/);
    const folder = this.folderId() ? [this.folderId()] : undefined;
    const direction = this.descending() ? -1 : 1;
    return this.items().filter(item => {
      if (scope === 'Trash' ? !item.deleted : item.deleted || item.archived !== (scope === 'Archive')) return false;
      if (!matchesFavorite(item, scope === 'Favorites') || !matchesFolder(item, folder) ||
          !matchesType(item, this.type())) return false;
      const searchable = [item.name, item.fields.username, item.fields.uri].join(' ').toLowerCase();
      return terms.every(term => searchable.includes(term));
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
  }

  settled() { return this.pending; }

  private transact(operation: () => Promise<void>, message: string, locking = false) {
    if ((this.busy() && !locking) || this.destroyed) return;
    const generation = ++this.generation;
    this.busy.set(true);
    this.alert.set('');
    this.pending = this.pending.then(async () => {
      try { await operation(); }
      catch { if (!this.destroyed && this.generation === generation) this.alert.set(message); }
      finally {
        if (this.generation === generation) {
          this.busy.set(false);
          if (this.destroyed) this.profile?.dispose();
          else this.activity();
        }
      }
    });
  }

  choose(alias: string) {
    this.alias.set(alias);
    this.alert.set('');
    this.screen.set('account');
  }

  authenticate(request: Credentials) {
    const storage = this.storage;
    if (!storage) return;
    const create = !this.alias();
    this.transact(async () => {
      const initial = create ? { ...sampleVault(), prefs: defaults } : undefined;
      const { profile, data } = await LocalProfile.open(storage, request.alias, request.password, initial);
      if (this.destroyed) { profile.dispose(); return; }
      this.profile = profile;
      this.alias.set(profile.alias);
      if (create) this.accounts.update(names => [...names, profile.alias].sort());
      this.install(data);
      this.show('All items');
    }, create ? 'Could not create the profile. Check the alias and storage.' :
      'Unable to unlock this profile. Check the test password and local data.');
  }

  private install(data: VaultData) {
    this.items.set(data.items);
    this.folders.set(data.folders);
    this.prefs.set(data.prefs);
  }

  private change(patch: Partial<VaultData>, after: () => void) {
    const profile = this.profile;
    const next = { items: this.items(), folders: this.folders(), prefs: this.prefs(), ...patch };
    if (patch.items) {
      const now = new Date().toISOString();
      const old = new Map(this.items().map(item => [item.id, item]));
      next.items = patch.items.map(item => old.get(item.id) === item ? item : {
        ...item, creationDate: item.creationDate ?? now, revisionDate: now,
        archivedDate: item.archived ? item.archivedDate ?? now : undefined,
        deletedDate: item.deleted ? item.deletedDate ?? now : undefined,
      });
    }
    const commit = () => { this.install(next); after(); };
    if (!profile) { commit(); return; }
    this.transact(async () => {
      await profile.save(next);
      if (!this.destroyed && this.profile === profile) commit();
    }, 'Change not saved. Check the fields or reopen the profile if another session changed it.');
  }

  start() {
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
    if (!this.destroyed && this.screen() !== 'start' && this.screen() !== 'account' && minutes > 0) {
      this.timeout = setTimeout(() => this.profile ? this.lock() : this.end(), minutes * 60_000);
    }
  }

  end() {
    clearTimeout(this.timeout);
    this.items.set([]);
    this.folders.set([]);
    this.selected.set(null);
    this.folderName.set('');
    this.editingFolder.set('');
    this.query.set('');
    this.folderId.set('');
    this.prefs.set(defaults);
    this.alias.set('');
    this.exported.set('');
    this.alert.set('');
    this.type.set(null);
    this.scope.set('All items');
    this.descending.set(false);
    this.page.set(0);
    this.folderOffset.set(0);
    // Re-evaluate lazy computeds before hiding them so their caches release item references.
    untracked(() => { this.results(); this.visible(); this.folderRows(); });
    this.screen.set('start');
  }

  lock() {
    const profile = this.profile;
    if (!profile) return;
    this.profile = undefined;
    this.end();
    this.choose(profile.alias);
    this.transact(() => profile.lock(), 'Could not finish SDK lock. The client was closed.', true);
  }

  exportBackup(password: string) {
    const profile = this.profile;
    const storage = this.storage;
    if (!profile || !storage?.persistent) return;
    this.transact(async () => {
      const encrypted = await profile.exportEncrypted(password);
      if (this.destroyed || this.profile !== profile) return;
      this.exported.set(storage.exportFile(newId(), encrypted));
    }, 'Unable to export the vault. Check the private test directory.');
  }

  ngOnDestroy() {
    this.destroyed = true;
    if (!this.busy()) this.profile?.dispose();
    this.end();
    console.log('closed');
  }

  show(scope: Scope) {
    this.scope.set(scope);
    this.folderId.set('');
    this.type.set(null);
    this.search('');
    this.back();
  }

  back() {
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

  filterType(value: string) {
    this.type.set(this.types.find(t => String(t) === value) ?? null);
    this.page.set(0);
  }

  selectFolder(id: string) {
    this.folderId.set(id);
    this.page.set(0);
  }

  edit(item: VaultItem) {
    this.selected.set(item);
    this.screen.set('edit');
  }

  create(type: CipherType) {
    const item = newItem(type);
    if (this.folderId() && this.folderId() !== NO_FOLDER) item.folderId = this.folderId();
    item.favorite = this.scope() === 'Favorites';
    this.edit(item);
  }

  save(item: VaultItem) {
    if (item.id) {
      const items = this.items().map(current => current.id === item.id ? recordChanges(current, item) : current);
      this.change({ items }, () => this.back());
    } else {
      this.change({ items: [...this.items(), { ...item, id: newId() }] }, () => this.show('All items'));
    }
  }

  move(item: VaultItem, changes: Partial<Pick<VaultItem, 'deleted' | 'archived' | 'favorite'>>) {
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

  savePreferences(prefs: Preferences) {
    this.change({ prefs }, () => { this.page.set(0); this.back(); this.activity(); });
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
    return !!name && !this.folders().some(folder =>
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
