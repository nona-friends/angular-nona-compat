import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, input, output, signal, type SimpleChanges } from '@angular/core';
import { CipherType } from '@bitwarden/common/vault/enums';
import { countCipherTypes } from '@bitwarden/importer/services/item-type-counts';
import { MY_VAULT } from '@bitwarden/vault/utils/vault-filter-predicates';
import type { ImportFormat } from './import-shell.js';
import type { Folder, VaultItem } from './model.js';
import { allowsImport, type SharedFolder, type Team } from './sharing.js';

const labels: Record<CipherType, string> = {
  [CipherType.Login]: 'Login', [CipherType.SecureNote]: 'Secure note', [CipherType.Card]: 'Card',
  [CipherType.Identity]: 'Identity', [CipherType.SshKey]: 'SSH key', [CipherType.BankAccount]: 'Bank account',
  [CipherType.DriversLicense]: 'Driver’s license', [CipherType.Passport]: 'Passport',
};

@Component({
  standalone: true,
  selector: 'vault-destination',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './import-destination.html',
})
export class ImportDestinationComponent {
  readonly busy = input.required<boolean>();
  readonly teams = input.required<Team[]>();
  readonly collections = input.required<SharedFolder[]>();
  readonly items = input.required<VaultItem[]>();
  readonly folders = input.required<Folder[]>();
  readonly alias = input.required<string>();
  readonly defaultOwner = input.required<string>();
  readonly defaultFolder = input.required<string>();
  readonly format = input.required<ImportFormat>();
  readonly confirmed = output<{ organizationId: string; collectionId: string }>();
  readonly previous = output<void>();
  readonly cancelled = output<void>();

  // Keep the placeholder distinct from an intentional personal destination.
  readonly personal = MY_VAULT;
  readonly personalAllowed = computed(() => !this.teams().some(team => team.myItemsId !== undefined));
  readonly owner = signal('');
  readonly folder = signal('');
  readonly sharing = signal(false);
  readonly destinations = computed(() => {
    if (!allowsImport(this.teams(), this.collections())) return [];
    const available = new Set(this.collections().filter(row => row.id).map(row => row.organizationId));
    return this.teams().filter(team => team.id &&
      (team.myItemsId !== undefined ? !!team.myItemsId : available.has(team.id)));
  });
  readonly team = computed(() => this.destinations().find(team => team.id === this.owner()));
  readonly choices = computed(() => {
    const team = this.team();
    if (!team || team.myItemsId !== undefined) return [];
    return this.collections().filter(row => row.id && row.organizationId === team.id);
  });
  readonly summary = computed(() => {
    const counts = countCipherTypes(this.items());
    return Object.values(CipherType).filter(type => counts[type]).map(type =>
      labels[type] + ' · ' + counts[type]).join('   ');
  });
  readonly problem = computed(() => {
    if (!allowsImport(this.teams(), this.collections())) return 'You need to manage a shared folder to import.';
    if (!this.items().length) return 'Choose a file containing at least one item.';
    if (this.items().length > 1000 || this.folders().length > 1000) {
      return 'Import up to 1,000 items and 1,000 new personal folders at a time.';
    }
    if (this.owner() === this.personal && this.personalAllowed()) return '';
    if (!this.owner()) return this.personalAllowed() ? 'Choose a destination.' :
      'Choose a destination. Organization policy prevents personal imports.';
    const team = this.team();
    if (!team) return 'The original organization is unavailable. Choose another destination.';
    if (this.items().some(item => item.archived)) return 'Archived items cannot be imported into an organization.';
    if (team.myItemsId) return '';
    if (!this.choices().some(row => row.id === this.folder())) return 'Choose a shared folder for these items.';
    return '';
  });
  readonly canImport = computed(() => !this.busy() && !this.problem() &&
    (this.owner() === this.personal || this.sharing()));

  ngOnChanges(changes: SimpleChanges) {
    // Defaults seed the preview only. A sync can clear the caller's owner
    // filter while this dialog is open. Never silently redirect that import.
    if (changes['alias'] || changes['format']) {
      this.owner.set(this.defaultOwner() || this.personal);
      this.folder.set(this.defaultFolder());
    }
    if (this.owner() === this.personal && !this.personalAllowed()) this.owner.set('');
    if (!this.choices().some(row => row.id === this.folder())) this.folder.set('');
    if (Object.keys(changes).some(key => key !== 'busy')) this.sharing.set(false);
  }

  chooseOwner(id: string) {
    if (this.busy() || (id === this.personal ? !this.personalAllowed() :
        !this.destinations().some(team => team.id === id))) return;
    this.owner.set(id);
    this.chooseFolder('');
  }

  chooseFolder(id: string) {
    if (this.busy()) return;
    this.folder.set(this.choices().some(row => row.id === id) ? id : '');
    this.sharing.set(false);
  }

  submit() {
    if (!this.canImport()) return;
    this.sharing.set(false);
    const team = this.team();
    if (team) this.confirmed.emit({ organizationId: team.id, collectionId: team.myItemsId ?? this.folder() });
    else if (this.owner() === this.personal && this.personalAllowed()) {
      this.confirmed.emit({ organizationId: '', collectionId: '' });
    }
  }
}
