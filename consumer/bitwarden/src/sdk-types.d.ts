// Upstream provides declarations for its SDK but omits the JS fallback namespace.
declare module '@bitwarden/sdk-internal/bitwarden_wasm_internal_bg.wasm.js' {
  export const memory: { readonly buffer: ArrayBuffer };
}
