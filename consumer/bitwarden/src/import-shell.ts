import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, input, linkedSignal, output, signal } from '@angular/core';
import { PluralizePipe } from '@bitwarden/angular/pluralize.pipe';
import { CipherType } from '@bitwarden/common/vault/enums';
import { pickerDisplayNameFor, pickerFormatsFor, isPickerVendor } from '@bitwarden/importer/components/import-source-select/picker-vendor-data';
import { importOptionsById, type ImportType } from '@bitwarden/importer/models/import-options';
import { countCipherTypes } from '@bitwarden/importer/services/item-type-counts';
import type { Folder, VaultItem } from './model.js';
import { RestoreComponent } from './backup.js';

export type ImportFormat = Extract<ImportType, 'bitwardencsv' | 'bitwardenjson'>;

// Desktop's picker groups these formats under one provider. Restrict the
// metadata to file readers actually available in this build.
function formats() {
  const vendor = 'bitwarden';
  if (!isPickerVendor(vendor)) throw Error('Missing import source');
  const provider = pickerDisplayNameFor(vendor);
  return pickerFormatsFor(vendor)
    .filter((id): id is ImportFormat => id === 'bitwardencsv' || id === 'bitwardenjson')
    .map(id => {
      const extension = id === 'bitwardencsv' ? 'csv' : 'json';
      const entry = importOptionsById[id];
      if (!entry.acceptedFileTypes.some(file => file === extension)) throw Error('Unexpected import format');
      const label = provider + (id === 'bitwardencsv' ? ' CSV' : ' encrypted JSON');
      return { id, label, keywords: (entry.name + ' ' + label).toLowerCase() };
    });
}
const sources = formats();

@Component({
  selector: 'vault-import',
  standalone: true,
  imports: [PluralizePipe, RestoreComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './import-shell.html',
})
export class ImportShellComponent {
  readonly alias = input.required<string>();
  readonly remote = input(false);
  readonly lastFile = input('');
  readonly busy = input.required<boolean>();
  readonly format = input.required<ImportFormat | null>();
  readonly files = input.required<string[]>();
  readonly preview = input.required<{ items: VaultItem[]; folders: Folder[] } | null>();
  readonly typeLabels = input.required<Record<CipherType, string>>();
  readonly chosen = output<ImportFormat>();
  readonly csv = output<string>();
  readonly backup = output<{file: string; password: string}>();
  readonly confirmed = output<void>();
  readonly previous = output<void>();
  readonly cancelled = output<void>();
  readonly file = linkedSignal(() => this.files().includes(this.lastFile()) ? this.lastFile() : this.files()[0] ?? '');
  readonly selection = signal<ImportFormat | null>(null);
  readonly query = signal('');
  readonly matches = computed(() => {
    const terms = this.query().trim().toLowerCase().split(/\s+/);
    return sources.filter(source => terms.every(term => source.keywords.includes(term)));
  });
  readonly selected = computed(() => this.matches().find(source => source.id === this.selection()));
  readonly summary = computed(() => {
    const counts = countCipherTypes(this.preview()?.items ?? []);
    return Object.values(CipherType).filter(type => counts[type]).map(type =>
      this.typeLabels()[type] + ' · ' + counts[type]);
  });

  proceed() {
    const selected = this.selected();
    if (selected && !this.busy() && !this.format()) this.chosen.emit(selected.id);
  }
}
