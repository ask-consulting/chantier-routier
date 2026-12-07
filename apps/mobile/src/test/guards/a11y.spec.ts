/**
 * What a screen reader needs from every screen, checked on the sources:
 *
 * - a `Pressable` says what it is (`accessibilityRole`);
 * - one with no text to read says its name (`accessibilityLabel`) — an icon alone is silent;
 * - nothing pressable inside what is read in one go: on iOS an `accessible`
 *   parent — a `View accessible`, a `Pressable` — hides the buttons it holds (#342).
 *
 * Exceptions are listed by hand, each with why, and each must still point at
 * a line that exists — emptied PR after PR, never added to lightly.
 */
// Node's own modules, typed here only: the app's tsconfig leaves Node's types out.
const { readdirSync, readFileSync, statSync } = jest.requireActual<{
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean };
}>('fs');
const { join, relative } = jest.requireActual<{ join(...parts: string[]): string; relative(from: string, to: string): string }>('path');
declare const __dirname: string;

const SRC = join(__dirname, '..', '..');
/** What a finger presses, by the names the app gives them. */
const PRESSABLE = ['Pressable', 'Button', 'Switch', 'TextInput', 'Field', 'Chip'];

const ALLOWED: { file: string; line: RegExp; why: string }[] = [];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'node_modules' || name === 'test' ? [] : sources(path);
    }
    return /\.tsx$/.test(name) && !/\.spec\.tsx$/.test(name) ? [path] : [];
  });
}

interface Tag {
  name: string;
  attributes: string;
  closing: boolean;
  selfClosing: boolean;
  start: number;
  end: number;
}

/** The JSX tags of a file, in order: braces and quotes skipped, so `{a > b}` never ends a tag. */
function tagsOf(source: string): Tag[] {
  const tags: Tag[] = [];
  const open = /<(\/?)([A-Z][\w.]*)/g;
  let found: RegExpExecArray | null;
  while ((found = open.exec(source))) {
    let index = open.lastIndex;
    let depth = 0;
    let quote: string | null = null;
    for (; index < source.length; index += 1) {
      const c = source[index]!;
      if (quote) {
        quote = c === quote ? null : quote;
      } else if (c === '"' || c === "'" || c === '`') {
        quote = c;
      } else if (c === '{') {
        depth += 1;
      } else if (c === '}') {
        depth -= 1;
      } else if (c === '>' && depth === 0) {
        break;
      }
    }
    const attributes = source.slice(open.lastIndex, index);
    tags.push({ name: found[2]!, attributes, closing: found[1] === '/', selfClosing: attributes.trimEnd().endsWith('/'), start: found.index, end: index + 1 });
    open.lastIndex = index + 1;
  }
  return tags;
}

const lineOf = (source: string, at: number) => source.slice(0, at).split('\n').length;
const has = (attributes: string, name: string) => new RegExp(`\\b${name}\\b`).test(attributes);
/** Read in one go: a View made `accessible`, or a Pressable (accessible by default). */
const grouping = (tag: Tag) => (tag.name === 'View' && /\baccessible(\s|=\{true\}|$)/.test(tag.attributes)) || tag.name === 'Pressable';

function problems(file: string, source: string): string[] {
  const found: string[] = [];
  const say = (at: number, what: string) => {
    const line = lineOf(source, at);
    const text = source.split('\n')[line - 1]!;
    if (!ALLOWED.some((allowed) => allowed.file === file && allowed.line.test(text))) {
      found.push(`${file}:${line}  ${what}`);
    }
  };
  const stack: { tag: Tag; groups: boolean }[] = [];
  for (const tag of tagsOf(source)) {
    if (tag.closing) {
      const at = stack.map((open) => open.tag.name).lastIndexOf(tag.name);
      if (at !== -1) {
        const opened = stack.splice(at)[0]!.tag;
        if (opened.name === 'Pressable' && !has(opened.attributes, 'accessibilityLabel') && !/<(AppText|Text)\b|\{t\(/.test(source.slice(opened.end, tag.start))) {
          say(opened.start, 'a Pressable with no text to read, and no accessibilityLabel');
        }
      }
      continue;
    }
    if (tag.name === 'Pressable' && !has(tag.attributes, 'accessibilityRole')) {
      say(tag.start, 'a Pressable with no accessibilityRole');
    }
    if (PRESSABLE.includes(tag.name) && stack.some((open) => open.groups)) {
      say(tag.start, `a ${tag.name} inside what is read in one go: hidden on iOS`);
    }
    if (!tag.selfClosing) {
      stack.push({ tag, groups: grouping(tag) });
    }
  }
  return found;
}

describe('accessibility (the guard)', () => {
  it('names every pressable thing, and nests none in what is read in one go', () => {
    const found = sources(SRC).flatMap((path) => problems(relative(SRC, path), readFileSync(path, 'utf8')));
    expect(found).toEqual([]);
  });

  it('keeps every allowed line in use', () => {
    for (const allowed of ALLOWED) {
      expect(readFileSync(join(SRC, allowed.file), 'utf8').split('\n').some((text) => allowed.line.test(text))).toBe(true);
    }
  });

  it('sees what it is meant to see', () => {
    // No role, and an icon alone: two.
    expect(problems('x.tsx', '<Pressable onPress={go}><Icon /></Pressable>')).toHaveLength(2);
    expect(problems('x.tsx', '<Pressable accessibilityRole="button" onPress={go}><AppText>{t("a")}</AppText></Pressable>')).toEqual([]);
    // A button in the block read in one go — and beside it, as it should be.
    expect(problems('x.tsx', '<View accessible accessibilityLabel="a"><AppText>a</AppText><Button onPress={go}>b</Button></View>')).toHaveLength(1);
    expect(problems('x.tsx', '<View accessible accessibilityLabel="a"><AppText>a</AppText></View><Button onPress={go}>b</Button>')).toEqual([]);
    // A `>` inside an attribute never ends the tag.
    expect(problems('x.tsx', '<Pressable accessibilityRole="button" accessibilityLabel="a" onPress={() => a > b}><Button>c</Button></Pressable>')).toHaveLength(1);
  });
});
