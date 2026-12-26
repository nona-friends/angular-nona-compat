import type { Observable } from 'rxjs';
import type { UserId } from '../../types/guid';

export interface EnvironmentService {
  getEnvironment$(userId: UserId): Observable<{ getHostname(): string }>;
}

// Only a type in ServerConfigResponse. The isolated client cannot select cloud regions.
export type Region = string;
