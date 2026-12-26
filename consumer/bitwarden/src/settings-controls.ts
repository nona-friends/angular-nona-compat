import { Component, CUSTOM_ELEMENTS_SCHEMA, input, output } from '@angular/core';

export interface SettingsOption<T extends string> {
  readonly label: string;
  readonly value: T;
}

@Component({
  standalone: true,
  selector: 'vault-settings-select',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <n-row [gap]="8">
      <span>{{ label() }}</span>
      <select [attr.aria-label]="label()" [value]="value()" (change)="choose($any($event.target).value)">
        @for (option of options(); track option.value) {
          <option [value]="option.value">{{ option.label }}</option>
        }
      </select>
    </n-row>
  `,
})
export class SettingsSelectComponent<T extends string> {
  readonly label = input.required<string>();
  readonly options = input.required<readonly SettingsOption<T>[]>();
  readonly value = input.required<T>();
  readonly valueChange = output<T>();

  choose(value: string) {
    const selected = this.options().find(option => option.value === value);
    if (selected) this.valueChange.emit(selected.value);
  }
}

@Component({
  standalone: true,
  selector: 'vault-settings-switch',
  template: `
    <input type="checkbox" [attr.aria-label]="label()" [checked]="checked()"
      (change)="checkedChange.emit($any($event.target).checked)">
  `,
})
export class SettingsSwitchComponent {
  readonly label = input.required<string>();
  readonly checked = input.required<boolean>();
  readonly checkedChange = output<boolean>();
}
