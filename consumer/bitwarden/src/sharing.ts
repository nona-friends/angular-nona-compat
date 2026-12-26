import {
  CollectionType, type Collection, type CollectionId, type OrganizationId,
  type PasswordManagerClient, type UnsignedSharedKey,
} from '@bitwarden/sdk-internal';
import { writeCollection } from '@bitwarden/sdk-internal/nona-http.js';
import { validSharedName } from './ui-limits.js';

export interface Team { id: string; name: string; memberId: string }
export interface SharedFolder { id: string; name: string; organizationId: string }
export type SharedCommand = {createTeam: true} | {organizationId: string; name: string; id?: string} | {remove: string};
export interface Assignment { organizationId: string; collectionIds: string[] }

function check(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid test organization, shared folder or ownership');
}

function validPath(name: string) {
  return validSharedName(name) && name.split('/').every(part => part.length && part === part.trim());
}

// Changes to an organization's wrapped key require a new login. Always ask
// the upstream SDK to load new memberships and to clear removed ones.
export async function openCollections(client: PasswordManagerClient,
    previous: Map<OrganizationId, UnsignedSharedKey>,
    next: Map<OrganizationId, UnsignedSharedKey>, rows: Collection[]) {
  for (const [id, key] of next) check(!previous.has(id) || previous.get(id) === key);
  if (next.size !== previous.size || [...next.keys()].some(id => !previous.has(id))) {
    const crypto = client.crypto();
    try { await crypto.initialize_org_crypto({ organizationKeys: next }); }
    finally { crypto.free(); }
  }
  const vault = client.vault();
  const collections = vault.collections();
  try {
    const names = new Set<string>();
    return rows.map((row): SharedFolder => {
      const view = collections.decrypt(row);
      check(view.id && view.id === row.id && view.organizationId === row.organizationId &&
        view.manage && !view.hidePasswords && !view.readOnly && validPath(view.name));
      const key = view.organizationId + '/' + view.name.toLowerCase();
      check(!names.has(key));
      names.add(key);
      return { id: String(view.id), name: view.name, organizationId: String(view.organizationId) };
    });
  } finally { collections.free(); vault.free(); }
}

export function checkAssignment(folders: SharedFolder[], owner: string, ids: string[]) {
  check(ids.length && ids.length === new Set(ids).size);
  const allowed = new Set(folders.filter(row => row.organizationId === owner).map(row => row.id));
  check(ids.every(id => allowed.has(id)));
}

export async function changeCollection(client: PasswordManagerClient, origin: string, access: () => string,
    teams: Team[], folders: SharedFolder[], command: SharedCommand) {
  if ('createTeam' in command) {
    check(teams.length < 3);
    const manager = client.organization_crypto_management();
    try {
      const made = await manager.make_org_keys();
      await writeCollection(origin, access(), 'POST', 'fixture/organizations', {
        key: made.organizationKey, keys: {
          publicKey: made.keyPair.publicKey, encryptedPrivateKey: made.keyPair.wrappedPrivateKey,
        },
      });
    } finally { manager.free(); }
    return;
  }
  if ('remove' in command) {
    const folder = folders.find(row => row.id === command.remove);
    check(folder && !folders.some(row => row.organizationId === folder.organizationId &&
      row.name.toLowerCase().startsWith(folder.name.toLowerCase() + '/')));
    await writeCollection(origin, access(), 'DELETE',
      'organizations/' + folder.organizationId + '/collections/' + folder.id);
    return;
  }
  const team = teams.find(row => row.id === command.organizationId);
  const { name, id } = command;
  check(team && validPath(name));
  check(!id || folders.some(row => row.id === id && row.organizationId === team.id));
  check(!folders.some(row => row.organizationId === team.id && row.id !== id &&
    row.name.toLowerCase() === name.toLowerCase()));
  const vault = client.vault();
  const collections = vault.collections();
  try {
    const encrypted = collections.encrypt({
      id: id as unknown as CollectionId | undefined, organizationId: team.id as unknown as OrganizationId,
      name, type: CollectionType.SharedCollection, hidePasswords: false, readOnly: false, manage: true,
      externalId: undefined, hasEnabledAccessRule: false,
    });
    const path = 'organizations/' + team.id + '/collections' + (id ? '/' + id : '');
    await writeCollection(origin, access(), id ? 'PUT' : 'POST', path, {
      name: encrypted.name, groups: [],
      users: [{id: team.memberId, manage: true, readOnly: false, hidePasswords: false}],
    });
  } finally { collections.free(); vault.free(); }
}
