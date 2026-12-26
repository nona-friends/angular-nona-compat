import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, input, output, signal } from '@angular/core';
import { EllipsisPipe } from '@bitwarden/angular/ellipsis.pipe';
import { type Folder, type VaultItem } from './model.js';

type Action = 'favorite' | 'unfavorite' | 'archive' | 'unarchive' | 'trash' | 'restore' | 'erase' | 'move';
export interface BulkChange { action: Action; ids: ReadonlySet<string>; folderId: string | null }

@Component({
  standalone: true,
  selector: 'vault-bulk',
  imports: [EllipsisPipe],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './bulk.html',
})
export class BulkComponent {
  readonly results = input.required<VaultItem[]>();
  readonly folders = input.required<Folder[]>();
  readonly trash = input.required<boolean>();
  readonly archive = input.required<boolean>();
  readonly changed = output<BulkChange>();
  readonly cancelled = output<void>();
  readonly picked = signal<ReadonlySet<string>>(new Set());
  readonly offset = signal(0);
  readonly visible = computed(() => this.results().slice(this.offset(), this.offset() + 5));
  readonly folderId = signal('');
  readonly confirm = signal<'trash' | 'erase' | null>(null);

  toggle(id: string, selected: boolean) {
    const ids = new Set(this.picked());
    if (selected) ids.add(id);
    else ids.delete(id);
    this.picked.set(ids);
  }

  clear() { this.picked.set(new Set()); }

  selectAll() {
    this.picked.set(new Set(this.results().map(item => item.id)));
  }

  apply(action: Action) {
    if (!this.picked().size) return;
    if ((action === 'trash' || action === 'erase') && this.confirm() !== action) {
      this.confirm.set(action);
      return;
    }
    this.changed.emit({ action, ids: this.picked(), folderId: this.folderId() || null });
  }
}

export function changeItems(items: VaultItem[], matches: VaultItem[], change: BulkChange): VaultItem[] {
  const selected = new Set(matches.filter(item => change.ids.has(item.id)).map(item => item.id));
  return items.flatMap(item => {
    if (!selected.has(item.id)) return [item];
    if (item.deleted) {
      if (change.action === 'erase') return [];
      if (change.action === 'restore') return [{ ...item, deleted: false, archived: false }];
      return [item];
    }
    switch (change.action) {
      case 'favorite': case 'unfavorite': return [{ ...item, favorite: change.action === 'favorite' }];
      case 'archive': case 'unarchive': return [{ ...item, archived: change.action === 'archive' }];
      case 'move': return [{ ...item, folderId: change.folderId }];
      case 'trash': return [{ ...item, deleted: true }];
      default: return [item];
    }
  });
}
