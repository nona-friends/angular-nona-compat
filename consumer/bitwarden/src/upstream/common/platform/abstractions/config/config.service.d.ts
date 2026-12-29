import type { Observable } from 'rxjs';
import type { ServerSettings } from '../../models/domain/server-settings.js';

export interface ConfigService {
  readonly serverSettings$: Observable<ServerSettings>;
}
