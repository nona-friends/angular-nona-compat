// Transport subset shared by ConfigApiService and ImportApiService.
export interface ApiService {
  send(method: 'POST' | 'GET', path: string, payload: unknown, authenticated: boolean | string, hasResponse: boolean): Promise<unknown>;
}
