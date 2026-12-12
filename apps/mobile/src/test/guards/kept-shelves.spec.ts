import { EXCEPTIONS, LISTS, SHELVES } from '@/shared/offline/shelf-names';

// Node's own modules, typed here only: the app's tsconfig leaves Node's types out.
const { readdirSync, readFileSync, statSync } = jest.requireActual<{
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean };
}>('fs');
const { join, relative } = jest.requireActual<{ join(...parts: string[]): string; relative(from: string, to: string): string }>('path');
declare const __dirname: string;


/** The shelf names a source writes: a literal or a template's fixed start — never one built from `SHELVES`. */
export function shelvesWritten(source: string): string[] {
  if (!/\bkeep\s*\(/.test(source) || !/device-store'/.test(source)) {
    return [];
  }
  const names = new Set<string>();
  for (const match of source.matchAll(/['`]([a-z][A-Za-z-]*\.[A-Za-z.-]*)(?=\$\{|['`])/g)) {
    names.add(match[1]!);
  }
  for (const match of source.matchAll(/\bkeep\s*\(\s*[\w.]+\s*,\s*['`]([^'`$]+)/g)) {
    names.add(match[1]!);
  }
  return [...names];
}

const PREFIXES: string[] = Object.values(SHELVES);
const underAPrefix = (name: string) => PREFIXES.some((prefix) => name.startsWith(prefix));

/**
 * Known: an exception, a list, or a shelf's own prefix — the name then built
 * with the worksite's id. A literal written *under* a prefix is not: it would
 * read as a shelf, and be left or purged by chance.
 */
const known = (name: string) => name in EXCEPTIONS || (Object.values(LISTS) as string[]).includes(name) || PREFIXES.includes(name);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      return name === 'test' ? [] : sources(full);
    }
    return /\.tsx?$/.test(name) && !/\.spec\.tsx?$/.test(name) ? [full] : [];
  });
}

describe('every shelf kept on the phone is purged by a right, or says why not', () => {
  const root = join(__dirname, '..', '..');
  const written = sources(root).flatMap((file) => shelvesWritten(readFileSync(file, 'utf8')).map((name) => ({ file: relative(root, file), name })));

  it('finds the shelves it checks — the scan itself works', () => {
    expect(written.map(({ name }) => name)).toEqual(expect.arrayContaining(['attendance.queue', 'access']));
  });

  it('none left out', () => {
    expect(written.filter(({ name }) => !known(name))).toEqual([]);
  });

  it('a new shelf forgotten: caught', () => {
    const forgotten = "import { keep } from '@/shared/offline/device-store';\nexport const keepIt = (a: string) => keep(a, 'x.y', 1);";
    expect(shelvesWritten(forgotten).filter((name) => !known(name))).toEqual(['x.y']);
    const template = "import { keep } from '@/shared/offline/device-store';\nconst n = (id: string) => `costs.day.${id}`;\nexport const k = (a: string, id: string) => keep(a, n(id), 1);";
    expect(shelvesWritten(template).filter((name) => !known(name))).toEqual(['costs.day.']);
  });

  it('no exception nor list under a shelf’s prefix, no prefix under another', () => {
    expect([...Object.keys(EXCEPTIONS), ...Object.values(LISTS)].filter(underAPrefix)).toEqual([]);
    expect(PREFIXES.filter((prefix) => PREFIXES.some((other) => other !== prefix && prefix.startsWith(other)))).toEqual([]);
  });

  it('a queue written under a shelf’s prefix: caught', () => {
    const queue = "import { keep } from '@/shared/offline/device-store';\nexport const k = (a: string) => keep(a, 'planning.queue', []);";
    expect(shelvesWritten(queue).filter((name) => !known(name))).toEqual(['planning.queue']);
  });

  it('every exception still written somewhere: none kept for nothing', () => {
    const names = written.map(({ name }) => name);
    expect(Object.keys(EXCEPTIONS).filter((exception) => !names.includes(exception))).toEqual([]);
  });
});

/** Imports `test/kept-raw` — the writer that skips `keep`'s check. */
/** A static import, or a dynamic one — `require(`, `jest.requireActual(` or `import(` — of any path ending in `kept-raw`. */
export const importsKeptRaw = (source: string) => /(?:\bfrom\s*|\b(?:require(?:Actual)?|import)\s*\(\s*)['"`][^'"`]*\/kept-raw(?:\.tsx?)?['"`]/.test(source);

describe('test/kept-raw writes what keep refuses: for the specs only', () => {
  const root = join(__dirname, '..', '..');
  function every(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? every(full) : /\.tsx?$/.test(name) ? [full] : [];
    });
  }
  const users = every(root).filter((file) => importsKeptRaw(readFileSync(file, 'utf8'))).map((file) => relative(root, file));

  it('used by specs — the scan itself works', () => {
    expect(users).toEqual(expect.arrayContaining(['shared/offline/kept-under-rights.spec.tsx']));
  });

  it.each([["import { keep } from './kept-rawness';"], ["// kept-raw"]])('« %s »: not an import of it', (line) => {
    expect(importsKeptRaw(line)).toBe(false);
  });

  it('imported by no file of the app', () => {
    expect(users.filter((file) => !/\.spec\.tsx?$/.test(file))).toEqual([]);
  });

  it.each([["import { keptRaw } from '@/test/kept-raw';"], ["import { keptRaw } from '../../test/kept-raw';"], ["import { keptRaw } from './kept-raw';"], ["const { keptRaw } = require('@/test/kept-raw');"], ["await import('../../test/kept-raw')"], ["jest.requireActual('@/test/kept-raw.ts')"]])('an import « %s »: seen', (line) => {
    expect(importsKeptRaw(line)).toBe(true);
  });
});

/** Imports AsyncStorage — statically, by `require(` or by `import(`. */
export const importsAsyncStorage = (source: string) =>
  /(?:\bfrom\s*|\b(?:require(?:Actual)?|import)\s*\(\s*)['"`]@react-native-async-storage\/async-storage(?:\/[^'"`]*)?['"`]/.test(source);

describe('AsyncStorage is written through device-store only', () => {
  const root = join(__dirname, '..', '..');
  function every(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? every(full) : /\.tsx?$/.test(name) ? [full] : [];
    });
  }
  const users = every(root).filter((file) => importsAsyncStorage(readFileSync(file, 'utf8'))).map((file) => relative(root, file));

  it('found where it is allowed — the scan itself works', () => {
    expect(users).toEqual(expect.arrayContaining(['shared/offline/device-store.ts', 'test/kept-raw.ts']));
  });

  it('imported by no other file of the app: every shelf goes through keep, its check and its purge', () => {
    const allowed = ['shared/offline/device-store.ts', 'test/kept-raw.ts', 'test/phone-full.ts'];
    expect(users.filter((file) => !allowed.includes(file) && !/\.spec\.tsx?$/.test(file))).toEqual([]);
  });

  it.each([
    ["import AsyncStorage from '@react-native-async-storage/async-storage';", true],
    ["const AsyncStorage = require('@react-native-async-storage/async-storage');", true],
    ["await import('@react-native-async-storage/async-storage')", true],
    ["import x from '@react-native-async-storage/async-storage/jest/async-storage-mock';", true],
    ["// @react-native-async-storage/async-storage", false],
  ])('« %s »: %s', (line, seen) => {
    expect(importsAsyncStorage(line)).toBe(seen);
  });
});
