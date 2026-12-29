import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, inject, input, output, signal, type SimpleChanges } from '@angular/core';
import { DesktopLanguage } from './language.js';
import { EllipsisPipe } from '@bitwarden/angular/ellipsis.pipe';
import type { VaultItem } from './model.js';
import type { SharedCommand, SharedFolder, Team } from './sharing.js';
import { validSharedName } from './ui-limits.js';

@Component({
  standalone: true,
  selector: 'vault-shared-folders',
  imports: [EllipsisPipe],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './shared-folders.html',
})
export class SharedFoldersComponent {
  readonly teams = input.required<Team[]>();
  readonly collections = input.required<SharedFolder[]>();
  readonly items = input.required<VaultItem[]>();
  readonly busy = input.required<boolean>();
  readonly selectedTeam = input.required<string>();
  readonly command = output<SharedCommand>();
  readonly opened = output<{ organizationId: string; collectionId: string }>();
  readonly cancelled = output<void>();

  readonly organizationId = signal('');
  readonly language = inject(DesktopLanguage);
  readonly selected = computed(() => this.teams().find(team => team.id === this.organizationId()));
  readonly canJoin = computed(() => this.teams().length < 3 && !this.teams().some(team => team.myItemsId));
  readonly name = signal('');
  readonly editing = signal('');
  readonly removing = signal('');
  readonly page = signal(0);
  readonly folders = computed(() => this.collections()
    .filter(folder => folder.organizationId === this.organizationId())
    .sort((a, b) => a.name.localeCompare(b.name)));
  readonly pages = computed(() => Math.max(1, Math.ceil(this.folders().length / 4)));
  readonly rows = computed(() => {
    const start = this.page() * 4;
    const folders = this.folders();
    const items = this.items().filter(item => item.organizationId === this.organizationId());
    return folders.slice(start, start + 4).map(folder => {
      const prefix = folder.name.toLowerCase() + '/';
      const ids = new Set(folders.filter(other => other.id === folder.id ||
        other.name.toLowerCase().startsWith(prefix)).map(other => other.id));
      let active = 0;
      let empty = ids.size === 1;
      for (const item of items) {
        // An item in both parent and child counts once. Trash and archive still
        // reference the collection and prevent removing it.
        if (!item.collectionIds?.some(id => ids.has(id))) continue;
        empty = false;
        if (!item.deleted && !item.archived) active++;
      }
      return { folder, active, empty, nested: ids.size > 1 };
    });
  });
  readonly problem = computed(() => {
    const name = this.name().trim();
    if (!validSharedName(name)) return 'Enter a name up to 1,014 UTF-8 bytes.';
    if (name.split('/').some(part => !part || part.trim() !== part)) {
      return 'Use a name on each side of / without spaces around the slash.';
    }
    if (this.folders().some(folder => folder.id !== this.editing() &&
        folder.name.toLowerCase() === name.toLowerCase())) return 'This shared folder already exists.';
    return '';
  });

  ngOnChanges(changes: SimpleChanges) {
    const teams = this.teams();
    const previousTeams = changes['teams']?.previousValue as Team[] | undefined;
    const joined = previousTeams && teams.find(team => team.myItemsId && !previousTeams.some(t => t.id === team.id));
    if (joined) this.select(joined.id);
    else if (changes['selectedTeam'] || !teams.some(team => team.id === this.organizationId())) {
      this.select(teams.find(team => team.id === this.selectedTeam())?.id ?? teams[0]?.id ?? '');
    }
    if (changes['items'] || changes['collections']) this.removing.set('');
    if (changes['collections']) {
      this.page.set(Math.min(this.page(), this.pages() - 1));
      // Wait for the parent to publish a successful change. On failure the
      // user can correct the draft and submit it again.
      const previous = changes['collections'].previousValue as SharedFolder[] | undefined;
      const name = this.name().trim();
      const index = this.folders().findIndex(folder => folder.name === name &&
        (this.editing() ? folder.id === this.editing() : !previous?.some(before => before.id === folder.id)));
      if (index !== -1) {
        this.page.set(Math.floor(index / 4));
        this.reset();
      }
      if (this.editing() && !this.folders().some(folder => folder.id === this.editing())) this.reset();
    }
  }

  select(id: string) {
    this.organizationId.set(id);
    this.page.set(0);
    this.reset();
  }

  reset() {
    this.editing.set('');
    this.name.set('');
    this.removing.set('');
  }

  createTeam() {
    if (!this.busy() && this.teams().length < 3) this.command.emit({ createTeam: true });
  }

  joinManaged() {
    if (!this.busy() && this.canJoin()) this.command.emit({ joinManaged: true });
  }

  rename(folder: SharedFolder) {
    if (this.selected()?.myItemsId || !this.folders().includes(folder)) return;
    this.editing.set(folder.id);
    this.name.set(folder.name);
  }

  save() {
    const organizationId = this.organizationId();
    const name = this.name().trim();
    const id = this.editing();
    if (this.busy() || this.removing() || this.problem() || !this.selected() || this.selected()?.myItemsId) return;
    if (id && !this.folders().some(folder => folder.id === id)) return;
    this.command.emit(id ? { organizationId, name, id } : { organizationId, name });
  }

  remove(id: string) {
    if (this.busy() || this.selected()?.myItemsId || this.removing() !== id ||
        !this.rows().some(row => row.folder.id === id && row.empty)) return;
    this.removing.set('');
    this.command.emit({ remove: id });
  }
}
