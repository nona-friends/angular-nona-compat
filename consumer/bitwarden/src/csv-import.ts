import * as papa from 'papaparse';
import { CipherRepromptType, CipherType, FieldType } from '@bitwarden/common/vault/enums';
import { newItem, type CustomField, type Folder, type VaultItem } from './model.js';
import { assertItemsFit } from './ui-limits.js';
import { newId } from './sdk.js';

// Personal test vaults only. Based on clients' BitwardenCsvImporter,
// BaseImporter and IndividualVaultExportService.buildCsvExport. Reject
// unsupported input instead of silently skipping rows, columns or fields.
const maxBytes = 1024 * 1024;
const maxItems = 1000;
const columns = new Set([
  'folder', 'favorite', 'type', 'name', 'notes', 'fields', 'reprompt', 'archivedDate',
  'login_uri', 'login_username', 'login_password', 'login_totp',
]);

class CsvError extends Error {}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CsvError(message);
}

function parse(text: string, maxRows: number) {
  // Keep the header as an ordinary row. In header mode Papa can rename
  // duplicate keys and report their contents to the console.
  const { data, errors, meta } = papa.parse<string[]>(text, {
    delimiter: ',', header: false, skipEmptyLines: true, preview: maxRows + 1,
  });
  check(!errors.length && !meta.truncated && data.length <= maxRows, 'Invalid or oversized CSV.');
  return data;
}

function headerName(column: string) {
  // Older individual exports also used the unprefixed login columns.
  return ['uri', 'username', 'password', 'totp'].includes(column) ? 'login_' + column : column;
}

function flag(value: string) {
  check(!value || value === '0' || value === '1', 'Invalid CSV flag.');
  return value === '1';
}

function archiveDate(value: string) {
  if (!value) return undefined;
  // Bitwarden writes UTC timestamps with Date.toISOString().
  const canonical = value.includes('.') ? value : value.slice(0, -1) + '.000Z';
  const date = new Date(value);
  check(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) &&
    Number.isFinite(date.getTime()) && date.toISOString() === canonical, 'Invalid CSV archive date.');
  return value;
}

function customFields(text: string) {
  const fields: CustomField[] = [];
  for (const line of text.split(/\r\n?|\n/)) {
    if (!line.trim()) continue;
    const split = line.lastIndexOf(': ');
    check(fields.length < 100 && split > 0 && line.slice(0, split).trim(), 'Invalid CSV custom fields.');
    // The upstream CSV format has no field type, only one "name: value" per line.
    fields.push({ type: FieldType.Text, name: line.slice(0, split), value: line.slice(split + 2) });
  }
  return fields;
}

function addresses(text: string) {
  if (!text.trim()) return [];
  check(!/[\r\n]/.test(text), 'Invalid CSV address list.');
  const [values] = parse(text, 1);
  check(values && values.length <= 100, 'Invalid CSV address list.');
  return values.map(value => value.trim()).filter(Boolean).map(value => {
    // Match BaseImporter.fixUri, but never truncate the address.
    const uri = !value.includes('://') && value.includes('.') ? 'http://' + value : value;
    check(uri.length <= 1000, 'CSV address too long.');
    return { uri };
  });
}

function prepare(data: string, existingFolders: Folder[]) {
  check(typeof data === 'string' && data.length <= maxBytes, 'CSV exceeds 1 MiB.');
  const encoded = new TextEncoder().encode(data);
  check(encoded.length <= maxBytes, 'CSV exceeds 1 MiB.');
  check(!data.includes('\0') && new TextDecoder('utf-8', { ignoreBOM: true }).decode(encoded) === data,
    'Invalid CSV text.');
  const [rawHeader, ...rows] = parse(data.replace(/^\uFEFF/, ''), maxItems + 1);
  check(rawHeader && rows.length, 'CSV needs a header and at least one item.');
  const header = rawHeader.map(headerName);
  check(header.every(name => columns.has(name)) && new Set(header).size === header.length &&
    header.includes('name') && (header.includes('type') || header.some(name => name.startsWith('login_'))),
    'Unsupported or duplicate CSV columns.');

  const now = new Date().toISOString();
  const folders: Folder[] = [];
  const ids = new Map<string, string>();
  for (const folder of existingFolders) {
    check(!ids.has(folder.name), 'Ambiguous existing folder names.');
    ids.set(folder.name, folder.id);
  }
  function folderId(value: string) {
    if (!value.trim()) return null;
    check(value.length <= 1000, 'CSV folder path too long.');
    const path = value.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = path.split('/');
    check(parts.length <= 16 && parts.every(part => part.trim()), 'Invalid CSV folder path.');
    // Process leaf first, then ensure its parent folders exist.
    for (let i = parts.length; i > 0; i--) {
      const name = parts.slice(0, i).join('/');
      if (ids.has(name)) continue;
      check(folders.length < maxItems, 'Too many CSV folders.');
      const id = newId();
      ids.set(name, id);
      folders.push({ id, name, revisionDate: now });
    }
    return ids.get(path)!;
  }

  const items = rows.map(row => {
    check(row.length === header.length && row.some(value => value.trim()), 'Invalid CSV row.');
    const get = (key: string) => row[header.indexOf(key)] ?? '';
    const type = header.includes('type') ? get('type').toLowerCase() : 'login';
    check(type === 'login' || type === 'note', 'Expected a login or note.');
    const item = newItem(type === 'login' ? CipherType.Login : CipherType.SecureNote);
    item.id = newId();
    item.creationDate = now;
    item.revisionDate = now;
    item.name = get('name').trim() ? get('name') : '--';
    item.notes = get('notes');
    item.favorite = flag(get('favorite'));
    const reprompt = get('reprompt') || String(CipherRepromptType.None);
    check(reprompt === String(CipherRepromptType.None) || reprompt === String(CipherRepromptType.Password),
      'Invalid CSV reprompt setting.');
    item.reprompt = reprompt === String(CipherRepromptType.Password);
    item.archivedDate = archiveDate(get('archivedDate'));
    item.archived = !!item.archivedDate;
    item.customFields = customFields(get('fields'));
    item.folderId = folderId(get('folder'));
    if (type === 'login') {
      for (const key of ['username', 'password', 'totp']) {
        const value = get('login_' + key);
        if (value) item.fields[key] = value;
      }
      const [first, ...extra] = addresses(get('login_uri'));
      if (first) item.fields.uri = first.uri;
      if (extra.length) item.additionalUris = extra;
    } else {
      check(!header.some((key, index) => key.startsWith('login_') && row[index]),
        'Unexpected login fields on a note.');
    }
    return item;
  });
  assertItemsFit(items, folders);
  return { items, folders };
}

/** Stage synthetic records only. The caller saves both arrays in one operation. */
export function prepareCsv(data: string, existingFolders: Folder[]): { items: VaultItem[]; folders: Folder[] } {
  try {
    return prepare(data, existingFolders);
  } catch (error) {
    // Parser and SDK exceptions must never expose pasted cell contents.
    if (error instanceof CsvError) throw error;
    throw new CsvError('Unable to prepare CSV import.');
  }
}
