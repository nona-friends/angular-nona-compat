import { TwoFactorProviderType } from './upstream/common/auth/enums/two-factor-provider-type.js';
import { IdentityTwoFactorResponse } from './upstream/common/auth/models/response/identity-two-factor.response.js';
import { TokenTwoFactorRequest } from './upstream/common/auth/models/request/identity-token/token-two-factor.request.js';

export type PromptCode = () => Promise<string | null>;

// Only the isolated fixture's one-provider challenge is supported. Reject
// mixed providers, policy changes and extra steps rather than dropping them.
export async function authenticatorFields(payload: unknown, prompt?: PromptCode) {
  if (!prompt || !payload || typeof payload !== 'object' || Object.keys(payload).length !== 4 ||
      !('error' in payload) || payload.error !== 'invalid_grant' ||
      !('error_description' in payload) || payload.error_description !== 'Two factor required.' ||
      !('TwoFactorProviders' in payload) || !('TwoFactorProviders2' in payload)) return null;
  const response = new IdentityTwoFactorResponse(payload);
  const provider = TwoFactorProviderType.Authenticator;
  const ids: unknown = response.twoFactorProviders;
  const providers = response.twoFactorProviders2;
  if (!Array.isArray(ids) || ids.length !== 1 || ids[0] !== String(provider) ||
      !providers || typeof providers !== 'object' || Array.isArray(providers) ||
      Object.keys(providers).length !== 1 || providers[provider] !== null) return null;

  const code = await prompt();
  if (!code || !/^[0-9]{6}$/.test(code)) return null;
  const request = new TokenTwoFactorRequest(provider, code, false);
  return 'twoFactorToken=' + request.token + '&twoFactorProvider=' + request.provider +
    '&twoFactorRemember=' + (request.remember ? '1' : '0');
}
