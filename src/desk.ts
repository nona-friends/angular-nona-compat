import { Component, Directive, CUSTOM_ELEMENTS_SCHEMA, EventEmitter, Input, Output, inject } from '@angular/core';
import { createNativeApplication } from './runtime.js';
import { TreeNode, TreeRenderer } from './tree.js';
import { configurePlatform, scheduling } from './scheduling.js';
import { TicketStore, type Ticket } from './ticket-store.js';
import { openNative } from './native.js';
import type { Gui } from './scene.js';

// Keep controls on the Renderer2 instruction path across the compiler matrix.
@Directive({selector: '[deskControl]', standalone: true})
class DeskControl {}

@Component({
  standalone: true, selector: 'ticket-editor', imports: [DeskControl], schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <n-column deskControl [gap]="4">
    <ng-content />
    <input deskControl placeholder="Название" [value]="draft.title"
      (input)="change.emit({title: $any($event.target).value})" />
    <p deskControl>{{ store.error() || ((draft.closed ? 'Закрыта' : 'Открыта') + ' · ' + (draft.urgent ? 'Срочный' : 'Обычный')) }}</p>
    <n-row deskControl [gap]="6">
    <button deskControl (click)="change.emit('closed')">Статус</button>
    <button deskControl (click)="change.emit('urgent')">Приоритет</button>
    <button deskControl (click)="save.emit()">Сохранить</button>
    <button deskControl (click)="cancel.emit()">Отмена</button>
    </n-row>
    </n-column>
  `
})
export class TicketEditor {
  readonly store = inject(TicketStore);
  @Input({required: true}) draft!: Ticket;
  @Output() change = new EventEmitter<'closed' | 'urgent' | {title: string}>();
  @Output() save = new EventEmitter<void>();
  @Output() cancel = new EventEmitter<void>();
}

@Component({
  standalone: true, selector: 'ticket-desk', imports: [DeskControl, TicketEditor], schemas: [CUSTOM_ELEMENTS_SCHEMA],
  providers: [TicketStore], templateUrl: './desk.html'
})
export class Desk {
  readonly store = inject(TicketStore);
  ngOnDestroy() { console.log('closed'); }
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

export async function openNativeDesk(gui: Gui) {
  const app = await openNative(gui, Desk, 'ticket-desk',
    {title:'Заявки Angular', width:860, height:700});
  app.addShortcut(114, 4, () => (app.instance as Desk).store.sort());
  return app;
}
