import type { Observable } from 'rxjs';
import type { UserId } from '../../types/guid';
import type { AuthenticationStatus } from '../enums/authentication-status';

export interface AuthService {
  readonly authStatuses$: Observable<Record<UserId, AuthenticationStatus>>;
  authStatusFor$(userId: UserId): Observable<AuthenticationStatus>;
}
