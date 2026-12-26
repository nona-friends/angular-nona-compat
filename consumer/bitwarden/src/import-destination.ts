import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, input, output, signal, type SimpleChanges } from '@angular/core';
import { CipherType } from '@bitwarden/common/vault/enums';
import { countCipherTypes } from '@bitwarden/importer/services/item-type-counts';
import { MY_VAULT } from '@bitwarden/vault/utils/vault-filter-predicates';
import type { ImportFormat } from './import-shell.js';
import type { Folder, VaultItem } from './model.js';
import type { SharedFolder, Team } from './sharing.js';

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

  readonly owner = signal('');
  readonly folder = signal('');
  readonly sharing = signal(false);
  readonly destinations = computed(() => {
    const available = new Set(this.collections().filter(row => row.id).map(row => row.organizationId));
    return this.teams().filter(team => team.id && available.has(team.id));
  });
  readonly team = computed(() => this.destinations().find(team => team.id === this.owner()));
  readonly choices = computed(() => this.collections().filter(row => row.id && row.organizationId === this.team()?.id));
  readonly summary = computed(() => {
    const counts = countCipherTypes(this.items());
    return Object.values(CipherType).filter(type => counts[type]).map(type =>
      labels[type] + ' · ' + counts[type]).join('   ');
  });
  readonly problem = computed(() => {
    if (!this.items().length) return 'Choose a file containing at least one item.';
    if (this.items().length > 1000 || this.folders().length > 1000) {
      return 'Import up to 1,000 items and 1,000 new personal folders at a time.';
    }
    if (!this.owner()) return '';
    if (!this.team()) return 'The original organization is unavailable. Choose another destination.';
    if (this.items().some(item => item.archived)) return 'Archived items cannot be imported into an organization.';
    if (!this.choices().some(row => row.id === this.folder())) return 'Choose a shared folder for these items.';
    return '';
  });
  readonly canImport = computed(() => !this.busy() && !this.problem() && (!this.owner() || this.sharing()));

  ngOnChanges(changes: SimpleChanges) {
    if (changes['alias'] || changes['defaultOwner'] || changes['defaultFolder'] || changes['format']) {
      // Keep a missing organization distinct from an intentional personal import.
      this.owner.set(this.defaultOwner() === MY_VAULT ? '' : this.defaultOwner());
      this.folder.set(this.defaultFolder());
    }
    if (!this.choices().some(row => row.id === this.folder())) this.folder.set('');
    if (Object.keys(changes).some(key => key !== 'busy')) this.sharing.set(false);
  }

  chooseOwner(id: string) {
    if (this.busy() || (id && !this.destinations().some(team => team.id === id))) return;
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
    this.confirmed.emit({ organizationId: this.owner(), collectionId: this.owner() ? this.folder() : '' });
  }
}
