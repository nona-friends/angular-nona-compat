import type { Observable } from 'rxjs';
import type { UserId } from '../../types/guid';

export interface EnvironmentService {
  getEnvironment$(userId: UserId): Observable<{ getHostname(): string }>;
}
