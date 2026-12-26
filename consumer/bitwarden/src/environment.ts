import { Component, input, output } from '@angular/core';

@Component({
  standalone: true,
  selector: 'vault-environment',
  template: `
    <label for="environment">Test environment</label>
    <select id="environment" [disabled]="busy()" [value]="current()" (change)="choose($any($event.target).value)">
      @for (origin of origins(); track origin) {
        <option [value]="origin">Local {{ $first ? 'A' : 'B' }} · {{ origin.slice(7) }}</option>
      }
    </select>`,
})
export class EnvironmentSelectorComponent {
  readonly origins = input.required<readonly string[]>();
  readonly current = input.required<string | null>();
  readonly busy = input.required<boolean>();
  readonly selected = output<string>();

  choose(origin: string) {
    if (!this.busy() && this.origins().includes(origin) && origin !== this.current()) this.selected.emit(origin);
  }
}
