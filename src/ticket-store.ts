import { Injectable, computed, signal } from '@angular/core';
declare const process: {env?: Record<string, string>};
const size = process.env?.NONA_DESK_RECORDS === '1000' ? 1000 : 250;

export interface Ticket {
  id: number;
  title: string;
  urgent: boolean;
  closed: boolean;
}

@Injectable()
export class TicketStore {
  private nextId = size + 1;
  private readonly items = signal<Ticket[]>(Array.from({ length: size }, (_, i) => ({
    id: i + 1, title: (i % 2 ? 'Печать ' : 'Доступ ') + (i + 1),
    closed: i % 2 === 1, urgent: i % 3 === 0
  })));
  readonly history = signal<{id: number, before?: Ticket}[]>([]);
  readonly recent = computed(() => this.history().slice(-5).map(h => '№' + h.id).join(' · '));
  readonly query = signal('');
  readonly onlyOpen = signal(false);
  readonly reverse = signal(false);
  readonly page = signal(1);
  readonly draft = signal<Ticket | null>(null);
  readonly error = signal('');
  readonly matches = computed(() => {
    const needle = this.query().trim().toLowerCase();
    const result = this.items().filter(t => (!this.onlyOpen() || !t.closed)
      && t.title.toLowerCase().includes(needle));
    return this.reverse() ? result.reverse() : result;
  });
  readonly pages = computed(() => Math.max(1, Math.ceil(this.matches().length / 5)));
  readonly rows = computed(() => this.matches().slice(this.page() * 5 - 5, this.page() * 5));

  search(value: string) { this.query.set(value); this.page.set(1); }
  filter() { this.onlyOpen.update(v => !v); this.page.set(1); }
  sort() { this.reverse.update(v => !v); this.page.set(1); }
  updateDraft(change: 'closed' | 'urgent' | {title: string}) {
    const current = this.draft();
    if (!current) return;
    if (typeof change !== 'string' && change.title.trim()) this.error.set('');
    this.draft.set(typeof change === 'string'
      ? {...current, [change]: !current[change]} : {...current, ...change});
  }
  edit(item?: Ticket) {
    this.error.set('');
    this.draft.set(item ? {...item} : {id: 0, title: '', closed: false, urgent: false});
  }
  save() {
    const draft = this.draft();
    if (!draft) return;
    const title = draft.title.trim();
    if (!title) {
      this.error.set('Введите название');
      return;
    }
    const ticket = {...draft, id: draft.id || this.nextId++, title};
    const before = this.items().find(t => t.id === ticket.id);
    this.history.update(list => [...list, {id: ticket.id, before}]);
    this.items.update(list => before
      ? list.map(t => t.id === ticket.id ? ticket : t)
      : [...list, ticket]);
    this.draft.set(null);
    this.page.set(Math.min(this.page(), this.pages()));
  }
  undo() {
    const change = this.history().at(-1);
    if (!change) return;
    const {id, before} = change;
    this.history.update(list => list.slice(0, -1));
    this.items.update(list => before
      ? list.map(t => t.id === id ? before : t)
      : list.filter(t => t.id !== id));
    this.page.set(Math.min(this.page(), this.pages()));
  }
}
