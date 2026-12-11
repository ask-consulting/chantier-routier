// Node's own modules, typed here only: the app's tsconfig leaves Node's types out.
const { readdirSync, readFileSync, statSync } = jest.requireActual<{
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean };
}>('fs');
const { join, relative } = jest.requireActual<{ join(...parts: string[]): string; relative(from: string, to: string): string }>('path');
declare const __dirname: string;

/**
 * A number of three digits or more, looked for as absent in what is kept —
 * `not.toMatch(/…|850|…/)` — without `(?<!\d)…(?!\d)` around it: a `savedAt`
 * like 1796998628503 holds « 850 », and the test fails at some hours only.
 */
export function bareNumbersIn(source: string): string[] {
  const found: string[] = [];
  // Written in the call, or kept in a constant the call names: `const PRICE = /…/` … `not.toMatch(PRICE)`.
  const named = [...source.matchAll(/not\.toMatch\(([A-Za-z_]\w*)\)/g)].map((match) => match[1]!);
  const patterns = [
    ...source.matchAll(/not\.toMatch\(\/((?:[^/\\\n]|\\.)+)\/[a-z]*\)/g),
    ...named.flatMap((name) => [...source.matchAll(new RegExp(`\\b${name}\\s*=\\s*\\/((?:[^/\\\\\\n]|\\\\.)+)\\/[a-z]*`, 'g'))]),
  ];
  for (const match of patterns) {
    // An alternative that is a number and nothing else: « PK 2+300 » or a day cannot sit inside a timestamp.
    for (const alternative of alternatives(match[1]!)) {
      if (/^\d{3,}$|^\d+\\D\?\d+$/.test(alternative)) {
        found.push(`${match[1]} — ${alternative}`);
      }
    }
  }
  // A number looked for as a piece of text: `not.toContain('3000')` finds it inside a timestamp just the same.
  for (const match of source.matchAll(/not\.toContain\(\s*(['"`])(\d{3,})\1\s*\)/g)) {
    found.push(`not.toContain(${match[1]}${match[2]}${match[1]}) — ${match[2]}`);
  }
  return found;
}

/**
 * The alternatives of a pattern at any depth — `cost|(?:3000|4500)` gives
 * `cost`, `3000`, `4500` — once the bounded groups, `(?<!\d)(?:…)(?!\d)`,
 * are taken out: those are whole numbers already.
 */
function alternatives(pattern: string): string[] {
  const unbounded = pattern.replace(/\(\?<!\\d\)\(\?:[^()]*\)\(\?!\\d\)/g, '|');
  const parts: string[] = [];
  let current = '';
  for (let i = 0; i < unbounded.length; i += 1) {
    const char = unbounded[i]!;
    if (char === '\\') {
      current += unbounded.slice(i, i + 2);
      i += 1;
    } else if (char === '|' || char === ')' || char === '(') {
      parts.push(current);
      current = '';
      // A group's own opening — `?:`, `?=`, `?<!` — is no part of an alternative.
      const opening = char === '(' ? /^\?(?::|=|!|<=|<!)/.exec(unbounded.slice(i + 1)) : null;
      i += opening ? opening[0].length : 0;
    } else {
      current += char;
    }
  }
  return [...parts, current].filter(Boolean);
}

function specs(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    // This file's own examples left out: they are bare on purpose.
    return statSync(full).isDirectory() ? specs(full) : /\.spec\.tsx?$/.test(name) && name !== 'whole-numbers.spec.ts' ? [full] : [];
  });
}

describe('an amount looked for as absent is a whole number, never a piece of a timestamp', () => {
  const root = join(__dirname, '..', '..');
  const files = specs(root);

  it('finds the specs it checks — the scan itself works', () => {
    expect(files.filter((file) => readFileSync(file, 'utf8').includes('not.toMatch(/(?<!\\d)')).length).toBeGreaterThan(5);
  });

  it('none bare', () => {
    expect(files.flatMap((file) => bareNumbersIn(readFileSync(file, 'utf8')).map((found) => `${relative(root, file)}: ${found}`))).toEqual([]);
  });

  it.each([
    ['expect(kept).not.toMatch(/cost|850|notes/);', ['cost|850|notes — 850']],
    ['expect(kept).not.toMatch(/(?<!\\d)(?:850|98765)(?!\\d)|cost/);', []],
    ['expect(kept).not.toMatch(/2026-11-30|st-1|PK 2\\+300/);', []],
    ['expect(kept).not.toMatch(/12\\D?500/);', ['12\\D?500 — 12\\D?500']],
    ['const PRICE = /unitPrice|42000/; expect(kept).not.toMatch(PRICE);', ['unitPrice|42000 — 42000']],
    ['const PRICE = /unitPrice|42000/; expect(kept).toMatch(PRICE);', []],
    ['expect(kept).not.toMatch(/cost|(?:3000|4500)/);', ['cost|(?:3000|4500) — 3000', 'cost|(?:3000|4500) — 4500']],
    ['expect(kept).not.toMatch(/(?<!\\d)(?:3000|4500)(?!\\d)|(12\\D?500)/);', ['(?<!\\d)(?:3000|4500)(?!\\d)|(12\\D?500) — 12\\D?500']],
    ["expect(kept).not.toContain('3000');", ["not.toContain('3000') — 3000"]],
    ["expect(kept).not.toContain('BC-2026-0007');", []],
    ["expect(kept).toContain('3000');", []],
    ['expect(kept).not.toMatch(/a{1000}|b/);', []],
  ])('« %s »: %j', (line, found) => {
    expect(bareNumbersIn(line)).toEqual(found);
  });
});
