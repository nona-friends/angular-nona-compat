import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, input, output, signal, type SimpleChanges } from '@angular/core';
import { VaultRemountOnDirective } from '@bitwarden/vault/directives/remount-on.directive';
import type { VaultItem } from './model.js';
import type { SharedFolder, Team } from './sharing.js';

const pageSize = 5;
type Choice = { id: string; label: string };

@Component({
  selector: 'vault-membership',
  standalone: true,
  imports: [VaultRemountOnDirective],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './membership.html',
})
export class MembershipComponent {
  readonly item = input.required<VaultItem>();
  readonly teams = input.required<Team[]>();
  readonly collections = input.required<SharedFolder[]>();
  readonly busy = input.required<boolean>();
  readonly saved = output<{ organizationId: string; collectionIds: string[] }>();
  readonly cancelled = output<void>();

  readonly destination = signal('');
  readonly confirmed = signal(false);
  readonly removalConfirmed = signal(false);
  readonly selected = signal<ReadonlySet<string>>(new Set());
  readonly page = signal(0);
  readonly destinations = computed(() => {
    const teams = this.teams();
    const owners = new Set(teams.map(team => team.id));
    const ids = new Set<string>();
    const available = new Set<string>();
    if (owners.size !== teams.length || owners.has('')) return [];
    for (const team of teams) {
      if (team.myItemsId === undefined) continue;
      if (!team.myItemsId || ids.has(team.myItemsId)) return [];
      ids.add(team.myItemsId);
      available.add(team.id);
    }
    for (const folder of this.collections()) {
      if (!folder.id || ids.has(folder.id) || !owners.has(folder.organizationId)) return [];
      ids.add(folder.id);
      available.add(folder.organizationId);
    }
    return teams.filter(team => available.has(team.id));
  });
  readonly organization = computed(() => {
    const id = this.item().organizationId || this.destination();
    return this.destinations().find(team => team.id === id);
  });
  readonly original = computed(() => new Set(this.item().collectionIds ?? []));
  readonly choices = computed<Choice[]>(() => {
    const team = this.organization();
    const item = this.item();
    if (!team || !item.id || item.archived || item.deleted) return [];
    const rows = this.collections().filter(folder => folder.organizationId === team.id)
      .map(folder => ({ id: folder.id, label: 'Folder · ' + folder.name }));
    // Desktop's canAccessDefaultCollection excludes items already solely in shared folders.
    if (team.myItemsId && (!item.organizationId || this.original().has(team.myItemsId))) {
      rows.unshift({ id: team.myItemsId, label: 'My items' });
    }
    // Never turn an inaccessible original assignment into an implicit removal.
    const ids = this.original();
    if (!!item.organizationId !== !!ids.size || ids.size !== (item.collectionIds?.length ?? 0) ||
        rows.filter(row => ids.has(row.id)).length !== ids.size) return [];
    return rows;
  });
  readonly removingMyItems = computed(() => {
    const id = this.organization()?.myItemsId;
    return !!id && this.original().has(id) && this.selected().size > 0 && !this.selected().has(id);
  });
  readonly pages = computed(() => Math.ceil(this.choices().length / pageSize));
  readonly visible = computed(() => {
    const first = this.page() * pageSize;
    return this.choices().slice(first, first + pageSize);
  });
  readonly canSave = computed(() => {
    if (this.busy() || !this.selected().size ||
        this.choices().filter(row => this.selected().has(row.id)).length !== this.selected().size) return false;
    if (!this.item().organizationId) return this.confirmed();
    if (this.removingMyItems() && !this.removalConfirmed()) return false;
    const original = this.original();
    return this.selected().size !== original.size || [...this.selected()].some(id => !original.has(id));
  });

  ngOnChanges(changes: SimpleChanges) {
    if (changes['item'] || changes['teams'] || changes['collections']) {
      this.destination.set(this.item().organizationId || this.destinations()[0]?.id || '');
      this.resetSelection();
    }
  }

  private resetSelection() {
    this.page.set(0);
    this.confirmed.set(false);
    this.removalConfirmed.set(false);
    this.selected.set(new Set(this.original()));
  }

  choose(rows: Choice[], id: string) {
    if (this.busy() || rows !== this.choices() || this.item().organizationId ||
        !this.destinations().some(team => team.id === id)) return;
    if (this.destination() === id) return;
    this.destination.set(id);
    this.resetSelection();
  }

  turnPage(rows: Choice[], from: number, offset: number) {
    const target = from + offset;
    if (!this.busy() && rows === this.choices() && from === this.page() && target >= 0 &&
        target < this.pages()) this.page.set(target);
  }

  toggle(row: Choice, checked: boolean) {
    if (this.busy() || !this.visible().includes(row) || typeof checked !== 'boolean' ||
        this.selected().has(row.id) === checked) return;
    const next = new Set(this.selected());
    if (checked) next.add(row.id);
    else next.delete(row.id);
    this.removalConfirmed.set(false);
    this.selected.set(next);
  }

  confirmTransfer(rows: Choice[], checked: boolean) {
    if (!this.busy() && rows === this.choices() && !this.item().organizationId) {
      this.confirmed.set(checked === true);
    }
  }

  confirmRemoval(selection: ReadonlySet<string>, checked: boolean) {
    if (!this.busy() && selection === this.selected() && this.removingMyItems()) {
      this.removalConfirmed.set(checked === true);
    }
  }

  save(rows: Choice[], selection: ReadonlySet<string>) {
    const organizationId = this.organization()?.id;
    if (!organizationId || rows !== this.choices() || selection !== this.selected() || !this.canSave()) return;
    const collectionIds = rows.filter(row => selection.has(row.id)).map(row => row.id);
    this.saved.emit({ organizationId, collectionIds });
  }
}
