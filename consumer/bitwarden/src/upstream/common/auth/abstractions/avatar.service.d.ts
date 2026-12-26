import type { Observable } from 'rxjs';
import type { UserId } from '../../types/guid';

export interface AvatarService {
  getUserAvatarColor$(userId: UserId): Observable<string | null>;
}
