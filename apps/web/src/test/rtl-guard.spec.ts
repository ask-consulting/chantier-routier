import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Start and end, never left and right (docs/11): in Arabic the page reads the
 * other way, and a side named in a class or a style stays where it was.
 *
 * Refused: Tailwind's physical utilities, whatever their variants (`md:ml-2`,
 * `-mr-1`), and their inline-style equivalents. In their place: `ms-`/`me-`,
 * `ps-`/`pe-`, `start-`/`end-`, `rounded-s`/`-e`, `border-s`/`-e`, `text-start`.
 * Tailwind 4's `space-x-*` and `divide-x-*` are logical already
 * (margin-inline, border-inline): allowed.
 */
const SRC = join(__dirname, '..');

/** A class, its variants taken off: `md:hover:-ml-2` is read `ml-2`. */
const PHYSICAL_CLASSES = [
  /^(m|p|scroll-m|scroll-p)[lr]-/,
  /^(left|right)-/,
  /^border-[lr](-|$)/,
  /^rounded-([lr]|[tb][lr])(-|$)/,
  /^(text|float|clear)-(left|right)$/,
  /^(origin|bg|object)-(.+-)?(left|right)$/,
  // A row turned by hand: a flex row already starts at the start, in either direction.
  /^flex-row-reverse$/,
];

/** A side named in a style object: `marginLeft`, `left: 0`, `textAlign: 'right'`. */
const PHYSICAL_STYLES = [
  /\b(margin|padding|border)(Left|Right)\w*\s*:/,
  /\bborder(Top|Bottom)(Left|Right)Radius\s*:/,
  // Wherever it stands: a style object written over several lines has it alone on its line.
  /\b(left|right)\s*:/,
  /textAlign\s*:\s*['"](left|right)['"]/,
  /flexDirection\s*:\s*['"]row-reverse['"]/,
];

/** A line naming a side on purpose, with why. Each must still match a line. */
const TIMELINE = 'A position on a line that runs left to right in every language — time, PKs — inside `dir="ltr"`.';
const ALLOWED: { file: string; line: RegExp; why: string }[] = [
  { file: 'features/planning/ui/gantt-chart.tsx', line: /style=\{\{ left: percent\(tick\.left\) \}\}/, why: TIMELINE },
  { file: 'features/planning/ui/gantt-chart.tsx', line: /style=\{\{ left: percent\(now\) \}\}/, why: TIMELINE },
  { file: 'features/planning/ui/gantt-chart.tsx', line: /^\s*left: percent\(barPosition\(task\.plannedStart, task\.plannedEnd, window\)\.left\),$/, why: TIMELINE },
  { file: 'features/planning/ui/planning-board.tsx', line: /style=\{\{ left: dayOffset\(span, day, zoom\) \}\}/, why: TIMELINE },
  { file: 'features/planning/ui/gantt-chart.tsx', line: /style=\{\{ left: percent\(end\) \}\}/, why: TIMELINE },
  { file: 'features/planning/ui/planning-board.tsx', line: /style=\{\{ left: bar\.left, width: Math\.max\(bar\.width, 3\), backgroundImage: late \? LATE_HATCH : undefined \}\}/, why: TIMELINE },
  { file: 'features/planning/ui/planning-board.tsx', line: /style=\{\{ left: end \}\}/, why: TIMELINE },
  { file: 'features/planning/ui/planning-board.tsx', line: /style=\{\{ left: now \}\}/, why: TIMELINE },
  // docs/33: the expected bar, its milestone, its « +N j » and the planned bar above it — on the same axis.
  { file: 'features/planning/ui/planning-board.tsx', line: /style=\{\{ left: place\.left \+ place\.width \/ 2 \}\}/, why: TIMELINE },
  { file: 'features/planning/ui/planning-board.tsx', line: /style=\{\{ left: planned\.left, width: Math\.max\(planned\.width, 3\) \}\}/, why: TIMELINE },
  { file: 'features/planning/ui/planning-board.tsx', line: /style=\{\{ left: place\.left, width: Math\.max\(place\.width, 3\), backgroundImage: LATE_HATCH \}\}/, why: TIMELINE },
  { file: 'features/planning/ui/planning-board.tsx', line: /style=\{\{ left: place\.left \+ Math\.max\(place\.width, 3\) \}\}/, why: TIMELINE },
  { file: 'features/contract/ui/linear-view.tsx', line: /return \{ left: `\$\{left\}%`, width/, why: TIMELINE },
  { file: 'features/my-worksites/ui/worksite-home.tsx', line: /style=\{\{ left: `\$\{bar\.left\}%`/, why: TIMELINE },
  // A name under `dir="auto"`: `text-start` would follow the name's script, not the screen's — the side comes from the locale (#616).
  { file: 'features/team/ui/team-page.tsx', line: /const screenSide = directionOf\(locale\) === 'rtl' \? 'text-right' : 'text-left';/, why: 'the screen’s side, chosen from its locale, for text in either script' },
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'test' ? [] : sources(path);
    }
    return /\.tsx?$/.test(name) && !/\.spec\.tsx?$/.test(name) ? [path] : [];
  });
}

/**
 * Whether a line names a side, as the guard reads it; a comment holds words, not
 * classes. Styles only in components: a model's `{ left: number }` is a name, not a style.
 */
export function namesSide(text: string, component = true): boolean {
  if (/^\s*(\/\/|\*|\/\*)/.test(text)) {
    return false;
  }
  if (component && PHYSICAL_STYLES.some((style) => style.test(text))) {
    return true;
  }
  return text
    .split(/[\s"'`{}()[\],;]+/)
    .map((token) => token.slice(token.lastIndexOf(':') + 1).replace(/^[!-]+/, ''))
    .some((token) => PHYSICAL_CLASSES.some((side) => side.test(token)));
}

describe('right to left, on the web (the guard)', () => {
  it('names no side in a class or a style: start and end only', () => {
    const found = sources(SRC).flatMap((path) => {
      const file = relative(SRC, path);
      return readFileSync(path, 'utf8')
        .split('\n')
        .flatMap((text, index) =>
          namesSide(text, file.endsWith('.tsx')) && !ALLOWED.some((allowed) => allowed.file === file && allowed.line.test(text)) ? [`${file}:${index + 1}  ${text.trim()}`] : [],
        );
    });
    expect(found).toEqual([]);
  });

  it('keeps every allowed line in use: one no longer there leaves the list', () => {
    for (const allowed of ALLOWED) {
      expect(readFileSync(join(SRC, allowed.file), 'utf8').split('\n').some((text) => allowed.line.test(text)), allowed.file).toBe(true);
    }
  });

  it('sees a side however it is written, and lets start and end pass', () => {
    for (const side of [
      'className="ml-2"',
      "cn('md:hover:-mr-1', x)",
      'className="absolute right-0 top-0"',
      'className="rounded-l-lg border-r"',
      'className="text-right"',
      'className="pl-[3px]"',
      'style={{ paddingLeft: `${depth}rem` }}',
      'style={{ left: 0 }}',
      "style={{ textAlign: 'left' }}",
      // A style object over several lines: the side alone on its line.
      '                        right: 0,',
      "style={{ borderTopLeftRadius: 4 }}",
      "style={{ flexDirection: 'row-reverse' }}",
      'className="origin-top-right bg-left object-right"',
      'className="flex flex-row-reverse"',
    ]) {
      expect(namesSide(side), side).toBe(true);
    }
    for (const logical of [
      'className="ms-2 -me-1 ps-4 pe-2 start-0 end-0 text-start rounded-s-lg border-e space-x-2 divide-x"',
      'className="size-4 rtl:rotate-180"',
      'style={{ paddingInlineStart: `${depth}rem` }}',
      '// the amount stays left-to-right',
      "{ href: '/planning', key: 'planning' }",
      "className='bg-primary text-primary-on-subtle'",
      'className="flex-row origin-center bg-cover object-contain"',
      "t('planned', { left })",
    ]) {
      expect(namesSide(logical), logical).toBe(false);
    }
    // A model's data named left: not a style.
    expect(namesSide('): { left: number; width: number } {', false)).toBe(false);
  });
});
