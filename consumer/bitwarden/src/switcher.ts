import { Component, computed, input, output } from '@angular/core';
import { NColumn, NRow } from 'angular-nona-compat';
import type { AccountSwitcherEntries } from './upstream/common/auth/account-switcher/account-switcher-entries.type.js';
import { AuthenticationStatus } from './upstream/common/auth/enums/authentication-status.js';
import { AvatarComponent } from './avatar.js';

type AccountId = AccountSwitcherEntries['inactive'][number]['id'];

@Component({
  selector: 'vault-switcher',
  standalone: true,
  imports: [NColumn, NRow, AvatarComponent],
  templateUrl: './switcher.html',
})
export class SwitcherComponent {
  readonly entries = input.required<AccountSwitcherEntries>();
  readonly busy = input.required<boolean>();
  readonly switched = output<AccountId>();
  readonly forgotten = output<AccountId>();
  readonly added = output<void>();
  readonly cancelled = output<void>();

  readonly inactive = computed(() => {
    const { active, inactive } = this.entries();
    return inactive.slice(0, active ? 4 : 5);
  });
  readonly status = {
    [AuthenticationStatus.LoggedOut]: 'Signed out',
    [AuthenticationStatus.Locked]: 'Locked',
    [AuthenticationStatus.Unlocked]: 'Unlocked',
  };
}
