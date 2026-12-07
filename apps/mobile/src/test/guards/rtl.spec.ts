// Node's own modules, typed here only: the app's tsconfig leaves Node's types out, so its code never leans on them.
const { readdirSync, readFileSync, statSync } = jest.requireActual<{
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean };
}>('fs');
const { join, relative } = jest.requireActual<{ join(...parts: string[]): string; relative(from: string, to: string): string }>('path');
declare const __dirname: string;

/**
 * Start and end, never left and right (docs/11, the brief): a style that
 * names a side stays on that side in Arabic, where the screen reads the other
 * way. React Native swaps some of them by default (`doLeftAndRightSwapInRTL`),
 * not all, and not text alignment: the rule is to name none.
 */
const SRC = join(__dirname, '..', '..');

const SIDES = [
  // A side set to a number: `right: 6`, `left: -4`.
  /\b(left|right)\s*:\s*-?\d/,
  // Margins, paddings, borders and corners named by a side.
  /\b(margin|padding)(Left|Right)\s*:/,
  /\bborder(Left|Right)(Width|Color)\s*:/,
  /\bborder(Top|Bottom)(Left|Right)Radius\s*:/,
  // Text aligned to a side.
  /textAlign\s*:\s*['"](left|right)['"]/,
];

/**
 * What names a side on purpose, each with why. Kept short: a line here is a
 * choice someone defends, never a way round the rule.
 */
const ALLOWED: { file: string; line: RegExp; why: string }[] = [];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'node_modules' || name === 'test' ? [] : sources(path);
    }
    return /\.tsx?$/.test(name) && !/\.spec\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('right to left (the guard)', () => {
  it('names no side in a style: start and end only', () => {
    const found = sources(SRC).flatMap((path) => {
      const file = relative(SRC, path);
      return readFileSync(path, 'utf8')
        .split('\n')
        .flatMap((text, index) =>
          SIDES.some((side) => side.test(text)) && !ALLOWED.some((allowed) => allowed.file === file && allowed.line.test(text)) ? [`${file}:${index + 1}  ${text.trim()}`] : [],
        );
    });
    expect(found).toEqual([]);
  });

  it('keeps every allowed line in use: one no longer there leaves the list', () => {
    for (const allowed of ALLOWED) {
      expect(readFileSync(join(SRC, allowed.file), 'utf8').split('\n').some((text) => allowed.line.test(text))).toBe(true);
    }
  });
});
