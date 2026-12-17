import { Component, Directive, EventEmitter, Input, Output, inject } from '@angular/core';
import { createNativeApplication } from './runtime.js';
import { TreeNode, TreeRenderer } from './tree.js';
import { configurePlatform, scheduling } from './scheduling.js';
import { TicketStore, type Ticket } from './ticket-store.js';

// Keep controls on the Renderer2 instruction path across the compiler matrix.
@Directive({selector: '[deskControl]', standalone: true})
class DeskControl {}

@Component({
  standalone: true, selector: 'ticket-editor', imports: [DeskControl],
  template: `
    <ng-content />
    <input deskControl placeholder="Название" [value]="draft.title"
      (input)="patch({ title: $any($event.target).value })" />
    <p deskControl>{{ store.error() || ((draft.closed ? 'Закрыта' : 'Открыта') + ' · ' + (draft.urgent ? 'Срочный' : 'Обычный')) }}</p>
    <button deskControl (click)="patch({closed: !draft.closed})">Статус</button>
    <button deskControl (click)="patch({urgent: !draft.urgent})">Приоритет</button>
    <button deskControl (click)="save.emit()">Сохранить</button>
    <button deskControl (click)="cancel.emit()">Отмена</button>
  `
})
class TicketEditor {
  readonly store = inject(TicketStore);
  @Input({required: true}) draft!: Ticket;
  @Output() draftChange = new EventEmitter<Ticket>();
  @Output() save = new EventEmitter<void>();
  @Output() cancel = new EventEmitter<void>();
  patch(change: Partial<Ticket>) { this.draftChange.emit({...this.draft, ...change}); }
}

@Component({
  standalone: true, selector: 'ticket-desk', imports: [DeskControl, TicketEditor],
  providers: [TicketStore], templateUrl: './desk.html'
})
class Desk {
  readonly store = inject(TicketStore);
}

export async function openDesk() {
  configurePlatform();
  const host = new TreeNode('element', 'ticket-desk');
  const renderer = new TreeRenderer(host);
  const {app, destroy} = await createNativeApplication(renderer, scheduling);
  try {
    app.bootstrap(Desk, host.name);
    await app.whenStable();
    return {app, destroy, host, renderer};
  } catch (error) {
    destroy();
    throw error;
  }
}
