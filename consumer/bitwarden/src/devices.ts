import { Component, CUSTOM_ELEMENTS_SCHEMA, inject, linkedSignal, type Signal } from '@angular/core';
import { DeviceManagementItemGroupComponent } from './upstream/devices/device-management-item-group.component.js';
import { DesktopLanguage } from './language.js';
import type { DeviceDisplayData } from './device-data.js';

export abstract class DeviceSession {
  abstract readonly rows: Signal<DeviceDisplayData[]>;
  abstract refresh(): void;
  abstract remove(row: DeviceDisplayData): void;
  abstract close(): void;
}

// Keep the Desktop dialog and its shared compact Angular list. Add only
// synthetic history controls, with no device trust or approval actions.
@Component({
  selector: 'auth-device-management',
  standalone: true,
  imports: [DeviceManagementItemGroupComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './devices.html',
})
export class DeviceManagementComponent {
  readonly session = inject(DeviceSession);
  readonly language = inject(DesktopLanguage);
  readonly text = (key: string) => this.language.label(key);
  readonly confirming = linkedSignal<DeviceDisplayData[], DeviceDisplayData | null>({
    source: this.session.rows, computation: () => null,
  });

  remove(row: DeviceDisplayData) {
    if (row.isCurrentDevice || this.confirming() !== row || !this.session.rows().includes(row)) return;
    this.confirming.set(null);
    this.session.remove(row);
  }
}
