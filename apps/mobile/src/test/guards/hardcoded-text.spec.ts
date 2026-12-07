/**
 * Every word a screen shows or says goes through `t()`, in French and in
 * Arabic (the brief): a sentence written in the JSX stays French in the
 * Arabic app. The roll call was found that way (#363).
 *
 * The JSX is read by the TypeScript compiler, not by patterns: a text between
 * two tags, and a string given to a prop that is shown or said aloud.
 *
 * Exceptions are by file, each with why, and each must still hold such a
 * text — emptied PR after PR, never added to lightly.
 */
// Node's and TypeScript's own modules, typed here only: the app's tsconfig leaves Node's types out.
const { readdirSync, readFileSync, statSync } = jest.requireActual<{
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean };
}>('fs');
const { join, relative } = jest.requireActual<{ join(...parts: string[]): string; relative(from: string, to: string): string }>('path');
declare const __dirname: string;

interface Node {
  kind: number;
  text?: string;
  name?: Node;
  initializer?: Node;
  getStart(file?: SourceFile): number;
}
interface SourceFile extends Node {
  getLineAndCharacterOfPosition(at: number): { line: number };
}
const ts = jest.requireActual<{
  createSourceFile(name: string, text: string, target: number, setParents: boolean, kind: number): SourceFile;
  forEachChild(node: Node, visit: (child: Node) => void): void;
  ScriptTarget: { Latest: number };
  ScriptKind: { TSX: number };
  SyntaxKind: { JsxText: number; JsxAttribute: number; StringLiteral: number; NoSubstitutionTemplateLiteral: number; JsxExpression: number };
}>('typescript');

const SRC = join(__dirname, '..', '..');

/** A word: two letters at least, Latin or Arabic — not a « · », a « / », a figure. */
const WORD = /[A-Za-zÀ-ÿ؀-ۿ]{2,}/;

/** The product's name, the same in either language. */
const BRAND = new Set(['Chantia', 'chantia']);

/** The props a person reads or hears. */
const SHOWN = new Set(['accessibilityLabel', 'accessibilityHint', 'placeholder', 'label', 'title']);

const ALLOWED: { file: string; why: string }[] = [
  // The feed's screens are mockups, made-up data in French, until their API (ui-redesign-social-style).
  { file: 'features/feed/ui/feed-screen.tsx', why: 'Mockup of the feed, before its API.' },
  { file: 'features/feed/ui/post-card.tsx', why: 'Mockup of the feed, before its API.' },
  { file: 'features/feed/ui/post-screen.tsx', why: 'Mockup of the feed, before its API.' },
  { file: 'features/feed/ui/publish-screen.tsx', why: 'Mockup of the feed, before its API.' },
  { file: 'features/notifications/ui/notifications-screen.tsx', why: 'Mockup of the notifications, before their API.' },
  { file: 'app/compose.tsx', why: 'Mockup of what can be published, before the feed’s API.' },
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'node_modules' || name === 'test' ? [] : sources(path);
    }
    return /\.tsx$/.test(name) && !/\.spec\.tsx$/.test(name) ? [path] : [];
  });
}

/** The words written in the JSX of a source, each with its line. */
export function hardcoded(source: string): { line: number; text: string }[] {
  const file = ts.createSourceFile('x.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: { line: number; text: string }[] = [];
  const say = (node: Node, text: string) =>
    BRAND.has(text.trim()) ||
    found.push({ line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, text: text.trim() });
  const literal = (node: Node | undefined): Node | undefined => {
    if (!node) {
      return undefined;
    }
    if (node.kind === ts.SyntaxKind.StringLiteral || node.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral) {
      return node;
    }
    // `label={'Texte'}`: the same string, in braces.
    if (node.kind === ts.SyntaxKind.JsxExpression) {
      let inner: Node | undefined;
      ts.forEachChild(node, (child) => {
        inner = child;
      });
      return inner && (inner.kind === ts.SyntaxKind.StringLiteral || inner.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral) ? inner : undefined;
    }
    return undefined;
  };
  const visit = (node: Node) => {
    if (node.kind === ts.SyntaxKind.JsxText && WORD.test(node.text ?? '')) {
      say(node, node.text!);
    }
    if (node.kind === ts.SyntaxKind.JsxAttribute && SHOWN.has(node.name?.text ?? '')) {
      const value = literal(node.initializer);
      if (value && WORD.test(value.text ?? '')) {
        say(node, value.text!);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('hard-coded text (the guard)', () => {
  it('writes no word in the JSX: every one goes through t()', () => {
    const found = sources(SRC).flatMap((path) => {
      const file = relative(SRC, path);
      return ALLOWED.some((allowed) => allowed.file === file) ? [] : hardcoded(readFileSync(path, 'utf8')).map(({ line, text }) => `${file}:${line}  ${text}`);
    });
    expect(found).toEqual([]);
  });

  it('keeps every allowed file in use: one with no such text left leaves the list', () => {
    for (const allowed of ALLOWED) {
      expect({ file: allowed.file, texts: hardcoded(readFileSync(join(SRC, allowed.file), 'utf8')).length > 0 }).toEqual({ file: allowed.file, texts: true });
    }
  });

  it('sees what it is meant to see', () => {
    expect(hardcoded('const a = <AppText>Tous présents</AppText>;')).toEqual([{ line: 1, text: 'Tous présents' }]);
    expect(hardcoded('const a = <AppText>الكل حاضر</AppText>;')).toHaveLength(1);
    expect(hardcoded('const a = <TextInput placeholder="Motif" />;')).toHaveLength(1);
    expect(hardcoded("const a = <View accessibilityLabel={'Chantier'} />;")).toHaveLength(1);
    expect(hardcoded('const a = <Chip label={`Chantier`} />;')).toHaveLength(1);
    // Through t(), a value, a sign: nothing.
    expect(hardcoded("const a = <AppText>{t('attendance.everybody')}</AppText>;")).toEqual([]);
    expect(hardcoded('const a = <AppText>{present} / {total} · {name}</AppText>;')).toEqual([]);
    expect(hardcoded('const a = <View testID="preview-banner" style={s} />;')).toEqual([]);
    // The product's name, as is.
    expect(hardcoded('const a = <AppText variant="display">Chantia</AppText>;')).toEqual([]);
    // Code around the JSX is not text.
    expect(hardcoded('const a = ok ? <View /> : null; const label = "Texte hors JSX";')).toEqual([]);
  });
});
