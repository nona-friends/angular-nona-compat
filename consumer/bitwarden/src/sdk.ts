import * as sdk from '@bitwarden/sdk-internal';
import * as fallback from '@bitwarden/sdk-internal/bitwarden_wasm_internal_bg.wasm.js';

// Load the JS build used by Bitwarden's WebSdkLoadService on non-Wasm targets.
// Only the module entry has init(). The Node entry requires WebAssembly.
(sdk as typeof sdk & { init(module: typeof fallback): void }).init(fallback);

function withClient<T>(run: (client: sdk.PasswordManagerClient) => T): T {
  const profile = new sdk.ManagedSettingsClient();
  try {
    const client = new sdk.PasswordManagerClient({}, undefined, profile);
    try { return run(client); } finally { client.free(); }
  } finally { profile.free(); }
}

export function withGenerator<T>(run: (client: sdk.GeneratorClient) => T): T {
  return withClient(client => {
    const generator = client.generator();
    try { return run(generator); } finally { generator.free(); }
  });
}

export function verificationCode(key: string, time: number) {
  return withClient(client => {
    const vault = client.vault();
    try {
      const totp = vault.totp();
      try { return totp.generate_totp(key, time); } finally { totp.free(); }
    } finally { vault.free(); }
  });
}

export function newId(): string { return sdk.PureCrypto.new_guid(); }
