import { of } from 'rxjs';
import { AuthenticationStatus } from './upstream/common/auth/enums/authentication-status.js';
import { DefaultAccountSwitcherService } from './upstream/common/auth/account-switcher/default-account-switcher.service.js';
import type { AccountSwitcherEntries } from './upstream/common/auth/account-switcher/account-switcher-entries.type.js';

// Only aliases of offline profiles opened during this process are switch
// targets. Each observable is a synchronous snapshot. No password, token,
// vault data or SDK client is held by the switcher or by its streams.
export function profileMenu(recent: string[], activeId: string, unlocked: boolean): AccountSwitcherEntries {
  const accounts = Object.fromEntries(recent.map(id => [id, {name: id, email: id + '@example.invalid'}]));
  const statuses = Object.fromEntries(recent.map(id => [id,
    unlocked && id === activeId ? AuthenticationStatus.Unlocked : AuthenticationStatus.Locked]));
  const active = recent.includes(activeId) ? {id: activeId, ...accounts[activeId]} : null;
  const service = new DefaultAccountSwitcherService({
    accounts$: of(accounts), activeAccount$: of(active), sortedUserIds$: of(recent),
  }, {
    authStatuses$: of(statuses), authStatusFor$: id => of(statuses[id]),
  }, {
    getUserAvatarColor$: () => of(null),
  }, {
    getEnvironment$: () => of({getHostname: () => 'offline.example.invalid'}),
  });
  let entries: AccountSwitcherEntries | undefined;
  const subscription = service.entries$.subscribe(value => entries = value);
  subscription.unsubscribe();
  if (!entries) throw Error('Missing account switcher snapshot');
  return entries;
}
