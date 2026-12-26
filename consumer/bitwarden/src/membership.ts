import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, input, output, signal, type SimpleChanges } from '@angular/core';
import type { VaultItem } from './model.js';
import type { SharedFolder, Team } from './sharing.js';

const pageSize = 5;

@Component({
  selector: 'vault-membership',
  standalone: true,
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
  readonly selected = signal<ReadonlySet<string>>(new Set());
  readonly page = signal(0);
  readonly destinations = computed(() => {
    const available = new Set(this.collections().filter(folder => folder.id).map(folder => folder.organizationId));
    const teams = this.teams().filter(team => team.id && available.has(team.id));
    return [...new Map(teams.map(team => [team.id, team] as const)).values()];
  });
  readonly organization = computed(() => {
    const id = this.item().organizationId || this.destination();
    return this.teams().find(team => team.id === id);
  });
  readonly choices = computed(() => {
    const id = this.organization()?.id;
    if (!id) return [];
    const own = this.collections().filter(folder => folder.id && folder.organizationId === id);
    return [...new Map(own.map(folder => [folder.id, folder] as const)).values()];
  });
  readonly original = computed(() => {
    const ids = new Set(this.item().organizationId ? this.item().collectionIds ?? [] : []);
    return new Set(this.choices().filter(folder => ids.has(folder.id)).map(folder => folder.id));
  });
  readonly pages = computed(() => Math.ceil(this.choices().length / pageSize));
  readonly visible = computed(() => {
    const first = this.page() * pageSize;
    return this.choices().slice(first, first + pageSize);
  });
  readonly canSave = computed(() => {
    if (this.busy() || !this.item().id || !this.organization() || !this.selected().size) return false;
    if (!this.item().organizationId) return this.confirmed();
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
    this.selected.set(new Set(this.original()));
  }

  choose(id: string) {
    if (this.busy() || this.item().organizationId || !this.destinations().some(team => team.id === id)) return;
    if (this.destination() === id) return;
    this.destination.set(id);
    this.resetSelection();
  }

  toggle(id: string, checked: boolean) {
    if (this.busy() || !this.choices().some(folder => folder.id === id)) return;
    const next = new Set(this.selected());
    if (checked) next.add(id);
    else next.delete(id);
    this.selected.set(next);
  }

  save() {
    const organizationId = this.organization()?.id;
    if (!organizationId || !this.canSave()) return;
    const collectionIds = this.choices().filter(folder => this.selected().has(folder.id)).map(folder => folder.id);
    if (collectionIds.length && collectionIds.length === this.selected().size) {
      this.saved.emit({ organizationId, collectionIds });
    }
  }
}
