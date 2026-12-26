import { Component, forwardRef, inject, input, LOCALE_ID, output } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import ru from '@angular/common/locales/ru';
import { I18nService } from '@bitwarden/common/platform/abstractions/i18n.service';
import { DeviceManagementDialogComponent } from './upstream/devices/device-management-dialog.component.js';
import { DeviceSession } from './devices.js';
import { DesktopLanguage } from './language.js';
import type { DeviceDisplayData } from './device-data.js';

// DatePipe in the original compact list resolves its locale per dialog.
registerLocaleData(ru);

@Component({
  selector: 'vault-devices',
  standalone: true,
  imports: [DeviceManagementDialogComponent],
  providers: [
    { provide: DeviceSession, useExisting: forwardRef(() => VaultDevices) },
    { provide: I18nService, useExisting: DesktopLanguage },
    { provide: LOCALE_ID, useFactory: () => inject(DesktopLanguage).locale() },
  ],
  template: '<app-device-management-dialog />',
})
export class VaultDevices extends DeviceSession {
  readonly rows = input.required<DeviceDisplayData[]>();
  readonly requested = output<DeviceDisplayData | undefined>();
  readonly closed = output<void>();
  refresh() { this.requested.emit(undefined); }
  remove(row: DeviceDisplayData) { this.requested.emit(row); }
  close() { this.closed.emit(); }
}
