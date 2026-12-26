import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, signal } from '@angular/core';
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

type Screen = 'start' | 'list' | 'create' | 'edit' | 'settings' | 'folders' | 'confirm' | 'bulk';
type Scope = 'All items' | 'Favorites' | 'Archive' | 'Trash';

@Component({
  standalone: true,
  selector: 'vault-desktop',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  imports: [PageComponent, ItemGroupComponent, CardContentComponent, VaultRemountOnDirective,
    EllipsisPipe, PluralizePipe, ItemEditorComponent, SettingsComponent, BulkComponent],
  templateUrl: './vault.html',
})
export class VaultDesktop {
  readonly screen = signal<Screen>('start');
  readonly folders = signal<Folder[]>([]);
  readonly items = signal<VaultItem[]>([]);
  readonly prefs = signal<Preferences>({ pageSize: 5, showUsername: true, lockMinutes: 5, confirmTrash: true });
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
  private sequence = 0;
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

  start() {
    const sample = sampleVault();
    this.items.set(sample.items);
    this.folders.set(sample.folders);
    this.show('All items');
    this.activity();
  }

  activity() {
    clearTimeout(this.timeout);
    const minutes = this.prefs().lockMinutes;
    if (this.screen() !== 'start' && minutes > 0) {
      this.timeout = setTimeout(() => this.end(), minutes * 60_000);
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
    this.screen.set('start');
  }

  ngOnDestroy() {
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
      this.items.update(items => items.map(current => current.id === item.id ? recordChanges(current, item) : current));
      this.back();
    } else {
      this.items.update(items => [...items, { ...item, id: 'new-' + ++this.sequence }]);
      this.show('All items');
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
      this.items.update(items => items.filter(current => current.id !== item.id));
      this.back();
    } else {
      this.move(item, { deleted: true });
    }
  }

  savePreferences(prefs: Preferences) {
    this.prefs.set(prefs);
    this.page.set(0);
    this.back();
    this.activity();
  }

  applyBulk(change: BulkChange) {
    const matches = this.results();
    this.items.update(items => changeItems(items, matches, change));
    this.page.set(0);
    this.back();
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
    this.folders.update(folders => id
      ? folders.map(folder => folder.id === id ? { id, name } : folder)
      : [...folders, { id: 'folder-' + ++this.sequence, name }]);
    if (!id) this.folderOffset.set(6 * Math.floor((this.folders().length - 1) / 6));
    this.editingFolder.set('');
    this.folderName.set('');
  }

  removeFolder(id: string) {
    this.folders.update(folders => folders.filter(folder => folder.id !== id));
    if (this.folderOffset() && !this.folderRows().length) this.folderOffset.update(start => start - 6);
    this.items.update(items => items.map(item => item.folderId === id ? { ...item, folderId: null } : item));
    if (this.folderId() === id) this.selectFolder('');
    if (this.editingFolder() === id) {
      this.editingFolder.set('');
      this.folderName.set('');
    }
  }
}
