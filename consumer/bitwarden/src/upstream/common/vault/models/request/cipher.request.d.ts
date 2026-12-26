import type { Cipher, EncryptionContext } from '@bitwarden/sdk-internal';

// Import request arrays contain the supported encrypted SDK projections.
export type CipherRequest = Pick<Cipher,
  'organizationId' | 'type' | 'favorite' | 'reprompt' | 'key' | 'name' | 'notes' | 'data' |
  'login' | 'card' | 'secureNote' | 'identity' | 'fields' | 'passwordHistory' | 'archivedDate'
> & Pick<EncryptionContext, 'encryptedFor' | 'encryptedByKeyId'> & {
  sshKey?: Omit<NonNullable<Cipher['sshKey']>, 'fingerprint'> & {
    keyFingerprint?: NonNullable<Cipher['sshKey']>['fingerprint'];
  };
};
