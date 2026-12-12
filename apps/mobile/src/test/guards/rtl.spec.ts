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
  // A side set to anything: a number, a token, a percentage — `right: 6`, `left: space.md`, `right: '50%'`.
  /\b(left|right)\s*:/,
  // Margins, paddings, borders and corners named by a side.
  /\b(margin|padding)(Left|Right)\s*:/,
  /\bborder(Left|Right)(Width|Color)\s*:/,
  /\bborder(Top|Bottom)(Left|Right)Radius\s*:/,
  // Text aligned to a side.
  /textAlign\s*:\s*['"](left|right)['"]/,
  // A row turned by hand: Yoga already lays a row from the start in either direction.
  /row-reverse/,
  // The direction read by hand — only to turn an icon that points (see `turned` below).
  /\bisRTL\b/,
];

/** An icon that points forward or back, turned in Arabic: the one use of `isRTL` in a style. */
const turned = /scaleX:\s*I18nManager\.isRTL\s*\?\s*-1\s*:\s*1/;

/** Whether a line names a side, as the guard reads it: a comment says words, not styles; an icon may turn. */
export function namesSide(text: string): boolean {
  if (/^\s*(\/\/|\*|\/\*)/.test(text)) {
    return false;
  }
  const code = text.replace(turned, '');
  return SIDES.some((side) => side.test(code));
}

/**
 * What names a side on purpose, each with why. Kept short: a line here is a
 * choice someone defends, never a way round the rule.
 */
const ALLOWED: { file: string; line: RegExp; why: string }[] = [
  { file: 'features/my-day/my-day.tsx', line: /t\('myDay\.marked'.*\bleft: count\(null\)/, why: 'A message’s value « left » (those not yet marked), not a style.' },
  { file: 'features/quantities/ui/quantity-screen.tsx', line: /t\('quantities\.planned'.*\bleft: leftToRight\(`\$\{formatQuantity\(left\)\}/, why: 'A message’s value « left » (the quantity still to do), not a style.' },
  { file: 'features/attendance/ui/roll-call-screen.tsx', line: /<AppText (variant="muted" )?style=\{\{ (fontWeight: '700', )?textAlign: 'left' \}\}>/, why: 'A name in either script, and its qualification, on the screen’s side: `left` is the start in React Native, swapped under RTL; `auto` would follow the name’s script (#616).' },
  { file: 'shared/i18n/direction.ts', line: /I18nManager\.isRTL === rightToLeft/, why: 'Where the app sets its direction: it must read the one in force.' },
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      // The messages hold words, not styles: their « left » is a sentence's.
      return name === 'node_modules' || name === 'test' || relative(SRC, path) === join('shared', 'i18n', 'messages') ? [] : sources(path);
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
          namesSide(text) && !ALLOWED.some((allowed) => allowed.file === file && allowed.line.test(text)) ? [`${file}:${index + 1}  ${text.trim()}`] : [],
        );
    });
    expect(found).toEqual([]);
  });

  it('sees a side whatever its value, and lets an icon turn', () => {
    // A number, a token, a percentage.
    expect(namesSide('  remove: { position: \'absolute\', right: 6 },')).toBe(true);
    expect(namesSide('  badge: { left: space.md },')).toBe(true);
    expect(namesSide("  dot: { right: '50%' },")).toBe(true);
    expect(namesSide('  reply: { marginLeft: 44 },')).toBe(true);
    expect(namesSide("  row: { flexDirection: 'row-reverse' },")).toBe(true);
    expect(namesSide("  at: { textAlign: I18nManager.isRTL ? 'right' : 'left' },")).toBe(true);
    // Start and end; an icon turned in Arabic; a comment.
    expect(namesSide('  remove: { end: 6, marginStart: space.md },')).toBe(false);
    expect(namesSide('<ChevronRight style={{ transform: [{ scaleX: I18nManager.isRTL ? -1 : 1 }] }} />')).toBe(false);
    expect(namesSide('      // the account is being left: nothing more to wait for.')).toBe(false);
  });

  it('every arrow that points forward or back turns in Arabic', () => {
    const arrows = sources(SRC).flatMap((path) =>
      readFileSync(path, 'utf8')
        .split('\n')
        .filter((text) => /<(Chevron|Arrow)(Left|Right)\b/.test(text)),
    );
    expect(arrows.length).toBeGreaterThan(3);
    expect(arrows.filter((text) => !turned.test(text))).toEqual([]);
  });

  it('keeps every allowed line in use: one no longer there leaves the list', () => {
    for (const allowed of ALLOWED) {
      expect(readFileSync(join(SRC, allowed.file), 'utf8').split('\n').some((text) => allowed.line.test(text))).toBe(true);
    }
  });
});
