import {
  CollectionType, type Collection, type CollectionId, type OrganizationId,
  type PasswordManagerClient, type UnsignedSharedKey,
} from '@bitwarden/sdk-internal';
import { writeCollection } from '@bitwarden/sdk-internal/nona-http.js';
import { newId } from './sdk.js';
import { validSharedName } from './ui-limits.js';

export interface Team { id: string; name: string; memberId: string; myItemsId?: string }
export interface SharedFolder { id: string; name: string; organizationId: string }
export type SharedCommand = {createTeam: true} | {joinManaged: true} |
  {organizationId: string; name: string; id?: string} | {remove: string};
export interface Assignment { organizationId: string; collectionIds: string[] }

// With the ownership policy on, Desktop requires at least one collection
// the user manages, even for an import to their default user collection.
export function allowsImport(teams: readonly Team[], folders: readonly SharedFolder[]) {
  return !teams.some(team => team.myItemsId) ||
    teams.some(team => !team.myItemsId && folders.some(row => row.organizationId === team.id));
}

// Bind fixture routing metadata inside the SDK-encrypted name. A swapped
// type or ID must fail even on the first sync with no previous snapshot.
function memberName(type: CollectionType, organization: OrganizationId, id: string) {
  return (type === CollectionType.DefaultUserCollection ? 'My items' : 'Team workspace') +
    ' · ' + organization + ' · ' + id;
}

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
    const folders: SharedFolder[] = [];
    for (const row of rows) {
      const view = collections.decrypt(row);
      check(view.id && view.id === row.id && view.organizationId === row.organizationId &&
        view.type === row.type && view.manage === row.manage && !view.hidePasswords &&
        !view.readOnly && validPath(view.name));
      let name = view.name;
      if (!view.manage) {
        check(name === memberName(view.type, view.organizationId, String(view.id)));
        // The default collection is addressed exclusively through Team.myItemsId.
        if (view.type === CollectionType.DefaultUserCollection) continue;
        name = 'Team workspace';
      }
      const key = view.organizationId + '/' + name.toLowerCase();
      check(!names.has(key));
      names.add(key);
      folders.push({ id: String(view.id), name, organizationId: String(view.organizationId) });
    }
    return folders;
  } finally { collections.free(); vault.free(); }
}

export function checkAssignment(folders: SharedFolder[], owner: string, ids: string[], teams: Team[]) {
  check(ids.length && ids.length === new Set(ids).size);
  const allowed = new Set(folders.filter(row => row.organizationId === owner).map(row => row.id));
  const mine = teams.find(team => team.id === owner)?.myItemsId;
  if (mine) allowed.add(mine);
  check(ids.every(id => allowed.has(id)));
}

// The loopback fixture has no private keys. Provision both encrypted names
// here. The UI only adopts the new membership after a complete SDK sync.
async function makeManaged(client: PasswordManagerClient, previous: Map<OrganizationId, UnsignedSharedKey>,
    key: UnsignedSharedKey) {
  const id = newId() as unknown as OrganizationId;
  check(!previous.has(id));
  const crypto = client.crypto();
  try { await crypto.initialize_org_crypto({ organizationKeys: new Map(previous).set(id, key) }); }
  finally { crypto.free(); }
  const vault = client.vault();
  const collections = vault.collections();
  try {
    const myItemsId = newId(), sharedId = newId();
    const seal = (collection: string, type: CollectionType) => collections.encrypt({
      id: collection as unknown as CollectionId, organizationId: id, name: memberName(type, id, collection),
      type, hidePasswords: false, readOnly: false,
      manage: false, externalId: undefined, hasEnabledAccessRule: false,
    }).name;
    return { id: String(id), myItemsId, sharedId, myItems: seal(myItemsId, CollectionType.DefaultUserCollection),
      shared: seal(sharedId, CollectionType.SharedCollection) };
  } finally { collections.free(); vault.free(); }
}

export async function changeCollection(client: PasswordManagerClient, origin: string, access: () => string,
    teams: Team[], folders: SharedFolder[], command: SharedCommand,
    keys: Map<OrganizationId, UnsignedSharedKey>) {
  if ('createTeam' in command || 'joinManaged' in command) {
    check(teams.length < 3 && (!('joinManaged' in command) || !teams.some(team => team.myItemsId)));
    const manager = client.organization_crypto_management();
    try {
      const made = await manager.make_org_keys();
      const managed = 'joinManaged' in command ? await makeManaged(client, keys, made.organizationKey) : undefined;
      await writeCollection(origin, access(), 'POST', 'fixture/organizations', {
        managed,
        key: made.organizationKey, keys: {
          publicKey: made.keyPair.publicKey, encryptedPrivateKey: made.keyPair.wrappedPrivateKey,
        },
      });
      return managed?.id;
    } finally { manager.free(); }
  }
  if ('remove' in command) {
    const folder = folders.find(row => row.id === command.remove);
    check(folder && teams.some(team => team.id === folder.organizationId && !team.myItemsId) &&
      !folders.some(row => row.organizationId === folder.organizationId &&
      row.name.toLowerCase().startsWith(folder.name.toLowerCase() + '/')));
    await writeCollection(origin, access(), 'DELETE',
      'organizations/' + folder.organizationId + '/collections/' + folder.id);
    return;
  }
  const team = teams.find(row => row.id === command.organizationId);
  const { name, id } = command;
  check(team && !team.myItemsId && validPath(name));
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
