// Only the transport contract used by ImportApiService. The caller supplies it.
export interface ApiService {
  send(method: 'POST', path: string, payload: unknown, authenticated: boolean, hasResponse: boolean): Promise<unknown>;
}
