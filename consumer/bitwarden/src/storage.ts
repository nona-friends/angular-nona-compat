// Test profiles only. The caller encrypts and authenticates the payload.
// No persistent state is enabled by default, even between instances.
const prefix = 'nona-bitwarden-test-v1-';
const suffix = '.enc';
const csvName = /^bitwarden-import-[a-zA-Z0-9_-]{1,48}\.csv$/;
const backupName = /^bitwarden-export-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/;
const limit = 8 * 1024 * 1024;

export function validAlias(name: string): boolean {
  return typeof name === 'string' && /^[a-z0-9_-]{1,32}$/.test(name);
}

interface Stats {
  dev: bigint;
  ino: bigint;
  mode: number | bigint;
  uid: number | bigint;
  nlink: number | bigint;
  size: number | bigint;
  ctimeMs: number | bigint;
  mtimeMs: number | bigint;
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
}

interface FileSystem {
  lstatSync(path: string, options: { bigint: true; throwIfNoEntry: false }): Stats | undefined;
  realpathSync(path: string): string;
  readdirSync(path: string): string[];
  readFileSync(path: string): Uint8Array;
  writeFileSync(path: string, data: Uint8Array, options: { flag: 'wx'; mode: number }): void;
  renameSync(from: string, to: string): void;
  unlinkSync(path: string): void;
}

declare const process: {
  env?: { NONA_BITWARDEN_TEST_DIR?: string };
  platform: string;
  geteuid(): number;
  getBuiltinModule(name: 'node:fs'): FileSystem;
};

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message);
}

const changed = 'Profile changed or is busy. Reopen it before saving.';
const unsafe = 'Unsafe profile file or directory.';
const invalid = 'Expected a non-empty encrypted profile of at most 8 MiB.';

function sameFile(a: Stats, b: Stats | undefined) {
  return !!b && a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.ctimeMs === b.ctimeMs && a.mtimeMs === b.mtimeMs;
}

function decode(bytes: Uint8Array) {
  check(bytes.length > 0 && bytes.length <= limit, invalid);
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

// Nona's synchronous API uses paths. This requires a trusted account and
// directory hierarchy. It cannot defend against a hostile same-UID process
// replacing a pathname between lstat and open/rename.
class PrivateDirectory {
  private readonly fs = process.getBuiltinModule('node:fs');
  private readonly uid = process.geteuid();
  private readonly root: Stats;

  constructor(private readonly directory: string) {
    check(directory.startsWith('/') && directory !== '/' && !directory.includes('\0'), unsafe);
    this.root = this.inspectDirectory();
  }

  private stat(path: string) {
    return this.fs.lstatSync(path, { bigint: true, throwIfNoEntry: false });
  }

  private inspectDirectory() {
    // A private leaf is insufficient when another user can swap its parent.
    // Sticky directories such as /tmp protect the next owned path component.
    let parent = '/';
    for (const part of this.directory.slice(1).split('/')) {
      check(part && part !== '.' && part !== '..', unsafe);
      const entry = this.stat(parent);
      check(entry && entry.isDirectory() && !entry.isSymbolicLink() &&
        (Number(entry.uid) === 0 || Number(entry.uid) === this.uid), unsafe);
      const mode = Number(entry.mode);
      check((mode & 0o022) === 0 || (mode & 0o1000) !== 0, unsafe);
      parent = (parent === '/' ? '/' : parent + '/') + part;
    }
    check(this.fs.realpathSync(this.directory) === this.directory, unsafe);
    const dir = this.stat(this.directory);
    check(dir && !dir.isSymbolicLink() && dir.isDirectory() && Number(dir.uid) === this.uid &&
      (Number(dir.mode) & 0o7777) === 0o700, unsafe);
    return dir;
  }

  private verifyDirectory() {
    const dir = this.inspectDirectory();
    check(dir.dev === this.root.dev && dir.ino === this.root.ino, unsafe);
  }

  private path(name: string) {
    return this.directory + '/' + prefix + name + suffix;
  }

  exportFile(id: string, encrypted: string) {
    check(/^[a-f0-9-]{36}$/.test(id), unsafe);
    this.verifyDirectory();
    const file = 'bitwarden-export-' + id + '.json';
    const bytes = new TextEncoder().encode(encrypted);
    check(bytes.length > 0 && bytes.length <= limit, invalid);
    const path = this.directory + '/' + file;
    this.fs.writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
    check(this.inspectFile(path) && decode(this.fs.readFileSync(path)) === encrypted, invalid);
    this.verifyDirectory();
    return file;
  }

  private inspectFile(path: string) {
    const file = this.stat(path);
    if (!file) return undefined;
    check(!file.isSymbolicLink() && file.isFile() && Number(file.uid) === this.uid &&
      Number(file.nlink) === 1 && (Number(file.mode) & 0o7777) === 0o600, unsafe);
    check(Number(file.size) > 0 && Number(file.size) <= limit, invalid);
    return file;
  }

  names() {
    this.verifyDirectory();
    const names: string[] = [];
    for (const file of this.fs.readdirSync(this.directory)) {
      if (!file.startsWith(prefix) || !file.endsWith(suffix)) continue;
      const name = file.slice(prefix.length, -suffix.length);
      if (validAlias(name) && this.inspectFile(this.path(name))) names.push(name);
    }
    this.verifyDirectory();
    return names.sort();
  }

  read(name: string): string | null {
    return this.readPrivate(this.path(name), limit);
  }

  csvFiles() {
    this.verifyDirectory();
    const files = this.fs.readdirSync(this.directory).filter(file => csvName.test(file));
    this.verifyDirectory();
    return files.sort();
  }

  csv(file: string): string {
    check(csvName.test(file), unsafe);
    const data = this.readPrivate(this.directory + '/' + file, 1024 * 1024);
    check(data !== null, 'Missing test CSV.');
    return data;
  }

  backupFiles(): string[] {
    this.verifyDirectory();
    const files = this.fs.readdirSync(this.directory).filter(file =>
      backupName.test(file) && this.inspectFile(this.directory + '/' + file));
    this.verifyDirectory();
    return files.sort();
  }

  backup(file: string): string {
    check(typeof file === 'string' && backupName.test(file), unsafe);
    const data = this.readPrivate(this.directory + '/' + file, limit);
    check(data !== null, 'Missing test backup.');
    return data;
  }

  private readPrivate(path: string, maxBytes: number): string | null {
    this.verifyDirectory();
    const before = this.inspectFile(path);
    if (!before) {
      this.verifyDirectory();
      return null;
    }
    check(Number(before.size) <= maxBytes, 'Test file too large.');
    const bytes = this.fs.readFileSync(path);
    this.verifyDirectory();
    check(bytes.length === Number(before.size) && sameFile(before, this.inspectFile(path)), changed);
    return decode(bytes);
  }

  write(name: string, expected: string | null, bytes: Uint8Array) {
    this.verifyDirectory();
    const path = this.path(name);
    const lock = path + '.lock';
    // The exclusive staging file is also the per-profile writer lock. A crash
    // may leave it behind. Never remove a pre-existing lock or retry unlocked.
    this.fs.writeFileSync(lock, bytes, { flag: 'wx', mode: 0o600 });
    const owned = this.inspectFile(lock);
    check(owned && Number(owned.size) === bytes.length, unsafe);
    try {
      const previous = this.inspectFile(path);
      check(this.read(name) === expected, changed);
      this.verifyDirectory();
      check(sameFile(owned, this.inspectFile(lock)), changed);
      const current = this.inspectFile(path);
      check(previous ? sameFile(previous, current) : !current, changed);
      // Same-directory rename publishes the complete file and releases the
      // lock in a single operation. This is atomic visibility, not fsync.
      this.fs.renameSync(lock, path);
    } catch (error) {
      this.verifyDirectory();
      if (sameFile(owned, this.inspectFile(lock))) this.fs.unlinkSync(lock);
      throw error;
    }
  }
}

export class ProfileStorage {
  readonly persistent: boolean;
  private readonly memory = new Map<string, string>();
  private readonly disk?: PrivateDirectory;

  constructor() {
    const directory = typeof process === 'undefined' ? undefined : process.env?.NONA_BITWARDEN_TEST_DIR;
    if (directory !== undefined) {
      check(process.platform === 'linux', 'Persistent test profiles require Linux.');
      this.disk = new PrivateDirectory(directory);
    }
    this.persistent = this.disk !== undefined;
  }

  names(): string[] {
    return this.disk ? this.disk.names() : [...this.memory.keys()].sort();
  }

  csvFiles() { return this.disk?.csvFiles() ?? []; }

  csv(file: string) {
    check(this.disk, 'Import requires a private test directory.');
    return this.disk.csv(file);
  }

  backupFiles(): string[] { return this.disk?.backupFiles() ?? []; }

  backup(file: string): string {
    check(this.disk, 'Restore requires a private test directory.');
    return this.disk.backup(file);
  }

  exportFile(id: string, encrypted: string) {
    check(this.disk, 'Export requires a private test directory.');
    return this.disk.exportFile(id, encrypted);
  }

  read(name: string): string | null {
    check(validAlias(name), 'Invalid profile alias.');
    return this.disk ? this.disk.read(name) : this.memory.get(name) ?? null;
  }

  write(name: string, expected: string | null, encrypted: string): void {
    check(validAlias(name), 'Invalid profile alias.');
    check(typeof encrypted === 'string' && encrypted.length <= limit, invalid);
    const bytes = new TextEncoder().encode(encrypted);
    check(decode(bytes) === encrypted, invalid);
    if (this.disk) return this.disk.write(name, expected, bytes);
    check(this.read(name) === expected, changed);
    this.memory.set(name, encrypted);
  }
}
