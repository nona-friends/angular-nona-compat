import { Component, CUSTOM_ELEMENTS_SCHEMA, NgModule, computed, input, output, signal } from '@angular/core';
import { BitErrorComponent } from './upstream/components/form-field/error.component.js';
export { BitFieldContainerDirective } from './upstream/components/form-field/field-container.directive.js';

// Limit the form-field import to the real error presenter used by the
// pinned card. The other controls in the web module depend on browser APIs.
@NgModule({imports: [BitErrorComponent], exports: [BitErrorComponent]})
export class FormFieldModule {}

@Component({
  selector: 'bit-control-card',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <fieldset [disabled]="disabled()">
      <n-row [gap]="8">
        <label [attr.for]="labelFor()"><ng-content select="bit-label" /></label>
        <ng-content />
      </n-row>
      <ng-content select="bit-hint" />
    </fieldset>
  `,
})
export class ControlCardComponent {
  readonly disabled = input.required<boolean>();
  readonly labelFor = input.required<string>();
}

export interface SettingsOption<T> {
  readonly label: string;
  readonly value: T;
}

@Component({
  standalone: true,
  selector: 'bit-select',
  template: `
    <select [id]="controlId()" [disabled]="disabled()" [attr.aria-invalid]="!!message()"
      [attr.aria-describedby]="formFieldControl.ariaDescribedBy()" [value]="value()"
      (change)="choose($any($event.target).value)">
      @for (option of options(); track option.value) {
        <option [value]="option.value">{{ option.label }}</option>
      }
    </select>
  `,
})
export class SelectComponent<T> {
  readonly controlId = input.required<string>();
  readonly disabled = input(false);
  readonly message = input('');
  readonly options = input.required<readonly SettingsOption<T>[]>();
  readonly value = input.required<T>();
  readonly valueChange = output<T>();
  // The Desktop card queries this projected component. Its own effect
  // owns the ordering and lifetime of the hint and validation IDs.
  readonly formFieldControl = {
    labelForId: this.controlId,
    required: signal(false).asReadonly(),
    hasError: computed(() => !!this.message()),
    error: computed<[string, {message: string}] | undefined>(() =>
      this.message() ? ['timeout', {message: this.message()}] : undefined),
    ariaDescribedBy: signal(''),
  };

  choose(value: string) {
    const selected = this.options().find(option => String(option.value) === value);
    if (!this.disabled() && selected) this.valueChange.emit(selected.value);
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
