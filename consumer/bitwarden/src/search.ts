import lunr from 'lunr';
import { CipherType, FieldType } from '@bitwarden/common/vault/enums';
import type { Folder, VaultItem } from './model.js';

interface SearchPlan {
  matches(item: VaultItem): boolean;
  error?: string;
}

function invalid(error: string): SearchPlan {
  return { matches: () => false, error };
}

// See SearchService and LunrSearchService in the pinned clients checkout.
// Normalize before tokenization so English stemming never alters Cyrillic,
// usernames or host names. Do not serialize the editor model into the index.
function normalize(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function subtitle(item: VaultItem): string {
  const f = item.fields;
  switch (item.type) {
    case CipherType.Login: return f.username || '';
    case CipherType.Card: return f.brand || ''; // Even the last four digits stay private.
    case CipherType.BankAccount: return f.bankName || '';
    case CipherType.SshKey: return f.keyFingerprint || '';
    case CipherType.Identity: return [f.firstName, f.lastName].join(' ');
    case CipherType.DriversLicense: return [f.firstName, f.lastName, f.issuingState].join(' ');
    case CipherType.Passport: return [f.givenName, f.surname, f.issuingCountry].join(' ');
    default: return '';
  }
}

function addresses(item: VaultItem, includePaths: boolean): string[] {
  if (item.type !== CipherType.Login) return [];
  const targets = new Set<string>();
  function add(raw: string) {
    // Only keep hierarchical hosts. Strip credentials, query and fragment
    // before either search path sees a URI. Never evaluate stored regexes.
    const address = raw.trim().replace(/^(?:[a-z][a-z0-9+.-]*:)?\/\//i, '').split(/[?#]/, 1)[0];
    const slash = address.indexOf('/');
    const authority = slash < 0 ? address : address.slice(0, slash);
    const hostPort = authority.slice(authority.lastIndexOf('@') + 1);
    const match = /^(\[[a-f\d:.]+\]|[^\s:\\@&]+)(?::(\d{1,5}))?$/i.exec(hostPort);
    if (!match) return;
    targets.add(normalize(match[1]));
    if (!includePaths) return;
    if (match[2]) {
      targets.add(normalize(hostPort));
      targets.add(match[2]);
    }
    if (slash >= 0) targets.add(normalize(hostPort + address.slice(slash).split('&', 1)[0]));
  }
  if (item.fields.uri && item.uriMatch !== 4) add(item.fields.uri);
  for (const address of item.additionalUris ?? []) {
    if (address.match !== 4) add(address.uri);
  }
  return [...targets];
}

function basic(terms: string[]): SearchPlan {
  return {
    matches(item) {
      if (item.reprompt) {
        const name = normalize(item.name);
        return terms.every(term => name.includes(term));
      }
      const targets = [normalize(item.name), normalize(subtitle(item)), ...addresses(item, false)];
      return terms.every(term => (term.length >= 8 && item.id.toLowerCase().startsWith(term)) ||
        targets.some(target => target.includes(term)));
    },
  };
}

const publicFields = ['shortid', 'name', 'subtitle', 'login.username', 'host'];
const explicitFields = ['login.uris', 'notes', 'fields', 'fields_joined'];
const filters = ['type', 'folder', 'favorite'];

// Inputs are immutable signal snapshots. A replaced or locked vault must not
// reuse the prior index, even if the item count and timestamps are unchanged.
const indexes = new WeakMap<VaultItem[], { key: string; index: lunr.Index }>();

function documentFor(item: VaultItem, requested: Set<string>): Record<string, string | string[]> {
  const name = normalize(item.name);
  if (item.reprompt) return { id: item.id, name };
  const doc: Record<string, string | string[]> = {
    id: item.id,
    shortid: item.id.slice(0, 8).toLowerCase(),
    name,
    subtitle: normalize(subtitle(item)),
    'login.username': item.type === CipherType.Login ? normalize(item.fields.username || '') : '',
    host: addresses(item, false),
  };
  if (requested.has('login.uris')) doc['login.uris'] = addresses(item, true);
  if (requested.has('notes')) doc.notes = normalize(item.notes);
  if (requested.has('fields') || requested.has('fields_joined')) {
    const values: string[] = [];
    for (const field of item.customFields ?? []) {
      if (field.name) values.push(normalize(field.name));
      if (field.type === FieldType.Text && field.value) values.push(normalize(field.value));
    }
    // Lunr keeps array entries intact; the joined version tokenizes words.
    if (requested.has('fields')) doc.fields = values;
    if (requested.has('fields_joined')) doc.fields_joined = values.join(' ');
  }
  return doc;
}

function indexFor(items: VaultItem[], requested: Set<string>) {
  const extra = explicitFields.filter(field => requested.has(field));
  const key = extra.join(',');
  const previous = indexes.get(items);
  if (previous?.key === key) return previous.index;

  const builder = new lunr.Builder();
  builder.ref('id');
  for (const field of [...publicFields, ...extra]) builder.field(field);
  // Indexing and wildcard expansion are synchronous. Bound both the corpus
  // and individual token lengths; never return a silently truncated index.
  let remaining = 1_000_000;
  if (items.length > 5000) return;
  for (const item of items) {
    const doc = documentFor(item, requested);
    for (const value of Object.values(doc)) {
      if (typeof value === 'string') {
        remaining -= value.length;
        if (remaining < 0 || (value.length > 1024 && value.split(/[\s-]+/).some(part => part.length > 1024))) return;
      } else {
        for (const token of value) {
          remaining -= token.length;
          if (remaining < 0 || token.length > 1024) return;
        }
      }
    }
    builder.add(doc);
  }
  const index = builder.build();
  indexes.set(items, { key, index });
  return index;
}

// Lunr 2.3.9 exports QueryParser and populates clause.presence. Neither
// declaration is present in @types/lunr 2.3.7. Parse once using the same
// parser as Index.search, then restrict unqualified terms to public fields.
const { QueryParser } = lunr as typeof lunr & {
  QueryParser: new (text: string, query: lunr.Query) => { parse(): lunr.Query };
};
type Clause = lunr.Query.Clause & { presence: lunr.Query.presence };
type Predicate = SearchPlan['matches'];

function filter(field: string, value: string, folders: Folder[]): Predicate | string {
  if (field === 'favorite') {
    if (value !== 'true' && value !== 'false') return 'Use favorite:true or favorite:false.';
    return item => item.favorite === (value === 'true');
  }
  if (field === 'type') {
    const name = value.replace(/[\s_’'-]/g, '');
    const type = Object.entries(CipherType).find(([key]) => key.toLowerCase() === name)?.[1];
    if (!type) return 'Unknown item type. Try type:login or type:securenote.';
    return item => item.type === type;
  }
  if (value === 'none') return item => item.folderId === null;
  const ids = new Set(folders.filter(folder => normalize(folder.name) === value).map(folder => folder.id));
  return item => item.folderId !== null && ids.has(item.folderId);
}

function advanced(text: string, items: VaultItem[], folders: Folder[]): SearchPlan {
  if (!text) return invalid('Enter a search after >, for example >name:mail.');
  if (/[~^"]/.test(text) || text.endsWith('\\')) {
    return invalid('Fuzzy searches, boosts and quotes are unsupported. Escape spaces with a backslash.');
  }
  if ((text.match(/\*/g) ?? []).length > 4) return invalid('Use at most four wildcards.');
  let clauses: Clause[];
  try {
    const query = new lunr.Query([...publicFields, ...explicitFields, ...filters]);
    clauses = new QueryParser(text, query).parse().clauses as Clause[];
  } catch {
    // Parser errors can contain private query text. Never display or log them.
    return invalid('Invalid field or search syntax. Try >name:mail or >type:login.');
  }
  if (!clauses.length || clauses.length > 12) return invalid('Use between 1 and 12 search terms.');
  const predicates: Predicate[] = [];
  const terms: Clause[] = [];
  const requested = new Set<string>();
  for (const clause of clauses) {
    const field = clause.fields.length === 1 ? clause.fields[0] : '';
    const value = clause.term;
    if (!value.trim()) return invalid('Enter a value for each search field.');
    if (filters.includes(field)) {
      if (value.includes('*')) return invalid('Use exact values for type, folder and favorite.');
      const predicate = filter(field, value, folders);
      if (typeof predicate === 'string') return invalid(predicate);
      const exclude = clause.presence === lunr.Query.presence.PROHIBITED;
      predicates.push(item => !item.reprompt && predicate(item) !== exclude);
      continue;
    }
    if (value.includes('*') && !/^\*?[^*]{2,}\*?$/.test(value)) {
      return invalid('Use * only at the edges of a term with at least two characters.');
    }
    if (field) requested.add(field);
    else clause.fields = publicFields;
    terms.push(clause);
  }

  // Metadata filters always narrow the text results. Inside the text query
  // Lunr retains its usual optional, required (+) and excluded (-) semantics.
  if (terms.length) {
    try {
      const index = indexFor(items, requested);
      if (!index) return invalid('Selected fields exceed the local index limits. Try a basic search.');
      const results = index.query(query => {
        for (const term of terms) query.clause(term);
      });
      const ids = new Set(results.map(result => result.ref));
      predicates.push(item => ids.has(item.id));
    } catch {
      return invalid('Advanced search is unavailable. Try a basic search.');
    }
  }
  return { matches: item => predicates.every(test => test(item)) };
}

export function compileSearch(query: string, items: VaultItem[], folders: Folder[]): SearchPlan {
  if (query.length > 256) return invalid('Search is limited to 256 characters.');
  const text = normalize(query).trim();
  if (!text) return { matches: () => true };
  if (text.startsWith('>')) return advanced(text.slice(1).trim(), items, folders);
  const terms = text.split(/\s+/);
  if (terms.length > 12) return invalid('Use at most 12 search terms.');
  return basic(terms);
}
