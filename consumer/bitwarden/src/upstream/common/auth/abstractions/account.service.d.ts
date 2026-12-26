import type { Observable } from 'rxjs';
import type { UserId } from '../../types/guid';

// Only the profile fields and streams read by DefaultAccountSwitcherService.
export type AccountInfo = { name: string | undefined; email: string };
export type Account = { id: UserId } & AccountInfo;

export interface AccountService {
  readonly accounts$: Observable<Record<UserId, AccountInfo>>;
  readonly activeAccount$: Observable<Account | null>;
  readonly sortedUserIds$: Observable<UserId[]>;
}
