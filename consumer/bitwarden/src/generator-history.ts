import { Injectable } from '@angular/core';
import { Algorithm, AlgorithmsByType, Type } from './upstream/generator/metadata/data.js';
import { GeneratedCredential } from './upstream/generator/generated-credential.js';
import { printableEntry } from './native-text.js';
import type { LocalProfile } from './profile.js';

export type HistoryRecord = ReturnType<GeneratedCredential['toJSON']>;
export type GeneratorAlgorithm = typeof Algorithm[keyof typeof Algorithm];

// Same order, duplicate rule and default limit as LocalGeneratorHistoryService.
const limit = 200;
const invalid = 'Generator history is unavailable.';

function category(algorithm: GeneratorAlgorithm) {
  if (algorithm === Algorithm.username) return Type.username;
  if (algorithm === Algorithm.plusAddress || algorithm === Algorithm.catchall) return Type.email;
  return Type.password;
}

export function restoreHistory(data: unknown): GeneratedCredential[] {
  if (data === undefined) return [];
  if (!Array.isArray(data) || data.length > limit) throw Error(invalid);
  const seen = new Set<string>();
  return data.map((entry: HistoryRecord) => {
    if (!entry || !entry.credential || !printableEntry(entry.credential) || seen.has(entry.credential) ||
        !Number.isSafeInteger(entry.generationDate) || entry.generationDate < 0 || entry.generationDate > 8640000000000000 ||
        typeof entry.category !== 'string' || !Object.prototype.hasOwnProperty.call(AlgorithmsByType, entry.category) ||
        !AlgorithmsByType[entry.category].some(id => id === entry.algorithm)) throw Error(invalid);
    seen.add(entry.credential);
    return GeneratedCredential.fromJSON(entry);
  });
}

// Give each unlock a separate object. A late callback from an editor cannot
// add entries to the next account or write a retired credential to the clipboard.
export class HistorySession {
  private entries: GeneratedCredential[];
  private closed = false;

  constructor(private profile?: LocalProfile) {
    this.entries = profile?.readHistory() ?? [];
  }

  get persistent() { return !!this.profile; }
  list(): readonly GeneratedCredential[] { return this.entries; }
  includes(entry: GeneratedCredential) { return !this.closed && this.entries.includes(entry); }

  track(value: string, algorithm: GeneratorAlgorithm) {
    if (this.closed || !value || this.entries.some(row => row.credential === value)) return;
    if (!printableEntry(value)) throw Error(invalid);
    this.replace([new GeneratedCredential(value, category(algorithm), Date.now(), algorithm),
      ...this.entries.slice(0, limit - 1)]);
  }

  clear() {
    if (!this.closed) this.replace([]);
  }

  private replace(entries: GeneratedCredential[]) {
    // The file can change between unlock and save. Do not claim a clear or
    // expose a replacement entry unless storage accepted it.
    this.profile?.writeHistory(entries.map(row => row.toJSON()));
    this.entries = entries;
  }

  close() {
    this.closed = true;
    this.entries = [];
    this.profile = undefined;
  }
}

@Injectable()
export class GeneratorHistory {
  private current?: HistorySession;
  open(profile?: LocalProfile) {
    this.close();
    this.current = new HistorySession(profile);
  }
  session() {
    if (!this.current) throw Error('Generator requires an open vault.');
    return this.current;
  }
  close() {
    this.current?.close();
    this.current = undefined;
  }
}
