import { PureCrypto, type Kdf, type PasswordManagerClient, type Cipher, type Folder } from '@bitwarden/sdk-internal';
import { expand } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { CipherType } from '@bitwarden/common/vault/enums';
import { prepareBackup } from './backup-data.js';

const limit = 8 * 1024 * 1024;
const encoder = new TextEncoder();
const protectedFormat = new Set(['encrypted', 'passwordProtected', 'salt', 'kdfType', 'kdfIterations',
  'kdfMemory', 'kdfParallelism', 'encKeyValidation_DO_NOT_EDIT', 'data']);
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

export function canExport(type: number) {
  // bitwarden-exporters/src/json.rs only serializes these five personal kinds.
  return type === CipherType.Login || type === CipherType.Card || type === CipherType.Identity ||
    type === CipherType.SecureNote || type === CipherType.SshKey;
}

function invalid(): never { throw Error('Cannot open the protected test export'); }

export async function exportPersonal(client: PasswordManagerClient, folders: Folder[],
    items: Cipher[], password: string, allowPartial: boolean) {
  if (password.length < 12 || password.length > 4096) throw Error('Invalid export password');
  // An organization item can have a personal folder. Select by ownership,
  // independently of the current view, search and folder filters.
  const active = items.filter(item => !item.organizationId && !item.deletedDate);
  const eligible = active.filter(item => canExport(item.type));
  if (!eligible.length || (!allowPartial && eligible.length !== active.length)) {
    throw Error('Confirm excluded item types before exporting');
  }
  const exporter = client.exporters();
  try {
    const json = await exporter.export_vault(folders, eligible, { EncryptedJson: { password } });
    // A successful SDK call can omit an unconvertible item. Check the
    // encrypted output itself before creating any file.
    verifyContents(json, password, eligible, folders);
    return json;
  } finally { exporter.free(); }
}

// Mirror the pinned clients' DefaultKeyGenerationService.deriveVaultExportKey
// and BitwardenPasswordProtectedImporter for a supplied export password.
// Limit this reader to the exact envelope and KDF settings produced here.
export function readProtectedExport(json: string, password: string): unknown {
  if (!password || password.length > 4096 || !json || json.length > limit) invalid();
  try {
    const row = JSON.parse(json);
    if (!row || Object.keys(row).some(name => !protectedFormat.has(name)) ||
        row.encrypted !== true || row.passwordProtected !== true ||
        typeof row.salt !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(row.salt) ||
        typeof row.encKeyValidation_DO_NOT_EDIT !== 'string' || !row.encKeyValidation_DO_NOT_EDIT.startsWith('2.') ||
        typeof row.data !== 'string' || !row.data.startsWith('2.')) invalid();
    // Keep both the algorithm and its parameters bounded. The SDK exporter
    // emits different envelopes for standalone and signed-in clients.
    let kdf: Kdf;
    if (row.kdfType === 1 && row.kdfMemory === 32 && row.kdfIterations === 6 && row.kdfParallelism === 4) {
      kdf = { argon2id: { iterations: 6, memory: 32, parallelism: 4 } };
    } else if (row.kdfType === 0 && row.kdfIterations === 600000 &&
        row.kdfMemory === null && row.kdfParallelism === null) {
      kdf = { pBKDF2: { iterations: 600000 } };
    } else invalid();
    const passwordBytes = encoder.encode(password);
    const key = new Uint8Array(64);
    try {
      const material = PureCrypto.derive_kdf_material(passwordBytes, encoder.encode(row.salt), kdf);
      try {
        if (material.length !== 32) invalid();
        for (const [index, label] of ['enc', 'mac'].entries()) {
          const part = expand(sha256, material, encoder.encode(label), 32);
          try { key.set(part, index * 32); } finally { part.fill(0); }
        }
      } finally { material.fill(0); }
      const validation = PureCrypto.symmetric_decrypt_string(row.encKeyValidation_DO_NOT_EDIT, key);
      if (!uuid.test(validation)) invalid();
      return JSON.parse(PureCrypto.symmetric_decrypt_string(row.data, key));
    } finally { key.fill(0); passwordBytes.fill(0); }
  } catch { invalid(); }
}

interface Row {id?: unknown; type?: number}
function sameRecords(expected: Row[], actual: unknown) {
  if (!Array.isArray(actual) || expected.length !== actual.length) return false;
  const ids = new Map(expected.map(row => [String(row.id), row.type]));
  if (ids.size !== expected.length) return false;
  return actual.every(row => typeof row?.id === 'string' && uuid.test(row.id) &&
    ids.get(row.id) === row.type && ids.delete(row.id));
}

export function verifyContents(json: string, password: string, items: Row[], folders: Row[]) {
  const contents = readProtectedExport(json, password);
  if (!contents || typeof contents !== 'object' || !('encrypted' in contents) || contents.encrypted !== false ||
      !('items' in contents) || !sameRecords(items, contents.items) ||
      !('folders' in contents) || !sameRecords(folders, contents.folders)) invalid();
  // Enforce the same format and count limits as the reader before publishing
  // a file. Never write a backup that this build cannot stage for restore.
  prepareBackup(contents, []);
}
