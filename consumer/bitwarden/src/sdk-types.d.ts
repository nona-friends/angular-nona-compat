// Upstream provides declarations for its SDK but omits the JS fallback namespace.
declare module '@bitwarden/sdk-internal/bitwarden_wasm_internal_bg.wasm.js' {
  export const memory: { readonly buffer: ArrayBuffer };
}

declare module '@bitwarden/sdk-internal/nona-http.js' {
  export function testOrigin(): string | null;
  export function testOrigins(): readonly string[];
  export function selectTestOrigin(origin: string): boolean;
  export function passwordLogin<T>(origin: string, device: string, signal: AbortSignal,
    challenge: (payload: unknown, resend?: (signal: AbortSignal) => Promise<void>) => Promise<string | null>,
    login: () => Promise<T>): Promise<T>;
  export function cancelRequests(scope?: 'recipient'): void;
  export function readServerConfig(origin: string, signal: AbortSignal): Promise<unknown>;
  export function postRegistrationStart(origin: string, request: {
    email: string; name: null; receiveMarketingEmails: boolean;
  }, signal: AbortSignal): Promise<string | null>;
  export function postPasswordHint(origin: string, request: {email: string}, signal: AbortSignal): Promise<void>;
  export function postImport(origin: string, token: string, path: string, payload: unknown): Promise<void>;
  export function deleteFolder(origin: string, id: string, token: string): Promise<void>;
  export function deviceRequest(origin: string, token: string, operation: 'list'): Promise<unknown>;
  export function deviceRequest(origin: string, token: string, operation: 'current', id: string): Promise<unknown>;
  export function deviceRequest(origin: string, token: string, operation: 'deactivate', id: string): Promise<void>;
  export function writeCollection(origin: string, token: string, method: 'POST' | 'PUT' | 'DELETE',
    path: string, payload?: unknown): Promise<void>;
  export function readAccount(origin: string, path: 'accounts/profile' | 'accounts/revision-date' | 'sync?excludeDomains=true',
    token: string): Promise<unknown>;
}
