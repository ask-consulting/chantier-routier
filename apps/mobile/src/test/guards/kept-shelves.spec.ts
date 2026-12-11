import { LISTS, SHELVES } from '@/shared/offline/kept-under-rights';

// Node's own modules, typed here only: the app's tsconfig leaves Node's types out.
const { readdirSync, readFileSync, statSync } = jest.requireActual<{
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean };
}>('fs');
const { join, relative } = jest.requireActual<{ join(...parts: string[]): string; relative(from: string, to: string): string }>('path');
declare const __dirname: string;

/**
 * What the phone keeps without a right of its own to purge it by — each with
 * why. Anything else kept must be a shelf of `SHELVES` or a list of `LISTS`.
 */
const EXCEPTIONS: Record<string, string> = {
  // The grant itself: what every purge is read against.
  access: 'the rights',
  // Write queues: the person's own entries not sent yet. The API checks each again when it gets it;
  // purged here, an entry would be lost without a word.
  'attendance.queue': 'own entries to send',
  'consumptions.queue': 'own entries to send',
  'deliveries.queue': 'own entries to send',
  'equipmentDay.queue': 'own entries to send',
  'expenses.queue': 'own entries to send',
  'hse.queue': 'own entries to send',
  'journal.queue': 'own entries to send',
  'quantities.queue': 'own entries to send',
  'done.queue': 'own entries to send',
  'controls.queue': 'own entries to send',
  // What was given up of those queues, said once to the person (`givenUpList`): keys of their own entries.
  'attendance.dropped': 'own entries given up',
  'consumptions.dropped': 'own entries given up',
  'deliveries.dropped': 'own entries given up',
  'done.dropped': 'own entries given up',
  'equipmentDay.dropped': 'own entries given up',
  'expenses.dropped': 'own entries given up',
  'hse.dropped': 'own entries given up',
  'journal.dropped': 'own entries given up',
  'quantities.dropped': 'own entries given up',
};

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

const known = (name: string) =>
  name in EXCEPTIONS ||
  (Object.values(LISTS) as string[]).includes(name) ||
  Object.values(SHELVES).some((prefix) => name.startsWith(prefix));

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

  it('every exception still written somewhere: none kept for nothing', () => {
    const names = written.map(({ name }) => name);
    expect(Object.keys(EXCEPTIONS).filter((exception) => !names.includes(exception))).toEqual([]);
  });
});
