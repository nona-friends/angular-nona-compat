import { ImportApiService } from '@bitwarden/importer/services/import-api.service';
import { ImportCiphersRequest } from '@bitwarden/common/models/request/import-ciphers.request';
import { ImportOrganizationCiphersRequest } from '@bitwarden/common/models/request/import-organization-ciphers.request';
import { KvpRequest } from '@bitwarden/common/models/request/kvp.request';
import { CollectionType, type Cipher, type Collection, type EncryptionContext, type Folder as SdkFolder,
  type PasswordManagerClient } from '@bitwarden/sdk-internal';
import { postImport } from '@bitwarden/sdk-internal/nona-http.js';
import type { Folder, VaultItem } from './model.js';
import type { Team } from './sharing.js';
import { toCipherView } from './cipher-map.js';
import { assertItemsFit } from './ui-limits.js';

export interface ImportTarget { organizationId: string; collectionId: string }
export interface ImportBatch { items: VaultItem[]; folders: Folder[] }

function check(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid or incomplete encrypted import');
}

// Project only fields of the pinned CipherRequest used by the two personal
// file readers. SDK objects already contain the encrypted wire strings.
// Do not spread a view, decrypted folder or entire cipher into a request.
function payload({cipher, encryptedFor, encryptedByKeyId}: EncryptionContext) {
  const { organizationId, type, favorite, reprompt, key, name, notes, data, login, card,
    secureNote, identity, sshKey, fields, passwordHistory, archivedDate } = cipher;
  check(key && !cipher.partialData && !cipher.deletedDate && !cipher.attachments?.length &&
    !cipher.bankAccount && !cipher.driversLicense && !cipher.passport);
  return { encryptedFor, encryptedByKeyId, organizationId, type, favorite, reprompt, key, name, notes, data,
    login, card, secureNote, identity, fields, passwordHistory, archivedDate,
    sshKey: sshKey && { privateKey: sshKey.privateKey, publicKey: sshKey.publicKey, keyFingerprint: sshKey.fingerprint } };
}

export async function prepareServerImport(client: PasswordManagerClient, accountId: string,
    batch: ImportBatch, target: ImportTarget, folders: ReadonlyMap<string, SdkFolder>,
    collections: ReadonlyMap<string, Collection>, teams: readonly Team[]) {
  const { items, folders: added } = batch;
  const { organizationId, collectionId } = target;
  const shared = organizationId ? collections.get(collectionId) : undefined;
  if (organizationId === '') {
    check(collectionId === '' && !teams.some(team => team.myItemsId !== undefined));
  } else {
    // Organization policy restricts only this team's destination. The same
    // account can still manage ordinary shared folders in other teams.
    const owners = teams.filter(team => team.id === organizationId);
    check(owners.length === 1 && organizationId && collectionId && shared?.id &&
      String(shared.id) === collectionId && String(shared.organizationId) === organizationId &&
      shared.readOnly === false && shared.hidePasswords === false && shared.hasEnabledAccessRule === false &&
      shared.defaultUserCollectionEmail == null && shared.externalId == null);
    const { myItemsId } = owners[0];
    if (myItemsId !== undefined) {
      check([...collections.values()].some(folder => folder.manage && folder.type === CollectionType.SharedCollection &&
        teams.some(team => !team.myItemsId && team.id === String(folder.organizationId))));
      check(collectionId === myItemsId && shared.type === CollectionType.DefaultUserCollection && shared.manage === false);
    } else {
      check(shared.type === CollectionType.SharedCollection && shared.manage === true);
    }
  }
  check(items.length > 0 && items.length <= 1000 && added.length <= 1000);
  assertItemsFit(items, added);
  const request = shared ? new ImportOrganizationCiphersRequest() : new ImportCiphersRequest();
  const indices = new Map<string, number>();
  const vault = client.vault();
  const folderClient = vault.folders();
  const ciphers = vault.ciphers();
  try {
    if (request instanceof ImportOrganizationCiphersRequest && shared) {
      request.collections.push({id: collectionId, name: shared.name, groups: [], users: []});
    }
    for (const folder of added) {
      check(folder.revisionDate && !folders.has(folder.id) && !indices.has(folder.id));
      const encrypted = folderClient.encrypt({id: undefined, name: folder.name, revisionDate: folder.revisionDate});
      indices.set(folder.id, request.folders.push({name: encrypted.name}) - 1);
    }
    const views = items.map((item, index) => {
      check(!item.deleted && !item.organizationId && !item.collectionIds?.length && !(shared && item.archived));
      if (item.folderId) {
        const id = item.folderId;
        if (!indices.has(id)) {
          const folder = folders.get(id);
          check(folder?.id);
          indices.set(id, request.folders.push({id, name: folder.name}) - 1);
        }
        request.folderRelationships.push(new KvpRequest(index, indices.get(id)!));
      }
      if (request instanceof ImportOrganizationCiphersRequest) {
        request.collectionRelationships.push(new KvpRequest(index, 0));
      }
      // Original and staged IDs never become server identities. Personal
      // folders are represented only in the index pairs, even for team items.
      return toCipherView({...item, folderId: null,
        ...(shared ? {organizationId, collectionIds: [collectionId]} : {})}, organizationId || undefined);
    });
    check(request.folders.length <= 1000);
    const encrypted = await ciphers.encrypt_list(views);
    check(encrypted.length === items.length);
    encrypted.forEach((row, index) => {
      check(String(row.encryptedFor) === accountId && String(row.cipher.id) === items[index].id &&
        String(row.cipher.organizationId ?? '') === organizationId);
      request.ciphers.push(payload(row));
    });
  } finally { ciphers.free(); folderClient.free(); vault.free(); }

  const existing = new Set(folders.keys());
  const expected = new Map(request.ciphers.map((row, i) => [row.key, items[i].folderId]));
  check(expected.size === request.ciphers.length);
  return {
    async send(origin: string, access: () => string) {
      const service = new ImportApiService({
        async send(method, path, body, authenticated, hasResponse) {
          check(method === 'POST' && authenticated && !hasResponse && body === request);
          await postImport(origin, access(), path, body);
        },
      });
      if (request instanceof ImportOrganizationCiphersRequest) {
        await service.postImportOrganizationCiphers(organizationId, request);
      } else await service.postImportCiphers(request);
    },
    // The fixture allocates fresh IDs and retains the SDK's wrapped keys.
    // A successful HTTP response alone cannot confirm an imported batch.
    verify(rows: Iterable<Cipher>, synced: ReadonlyMap<string, SdkFolder>) {
      // New folder IDs are allocated by the server. Resolve their encrypted
      // names in the snapshot, including parents with no direct item.
      const created = new Map<string, string>();
      for (const [id, folder] of synced) {
        if (existing.has(id)) continue;
        check(!created.has(folder.name));
        created.set(folder.name, id);
      }
      const ids = request.folders.map(folder => {
        const id = folder.id ?? created.get(folder.name);
        check(id && synced.get(id)?.name === folder.name);
        return id;
      });
      const seen = new Set<string>();
      for (const row of rows) {
        if (!row.key || !expected.has(row.key)) continue;
        const staged = expected.get(row.key);
        check(String(row.folderId ?? '') === (staged ? ids[indices.get(staged)!] : ''));
        check(!seen.has(row.key) && String(row.organizationId ?? '') === organizationId &&
          (shared ? row.collectionIds.length === 1 && String(row.collectionIds[0]) === collectionId :
            !row.collectionIds.length));
        seen.add(row.key);
      }
      check(seen.size === items.length);
    },
  };
}
