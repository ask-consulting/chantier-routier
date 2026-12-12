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
  expression?: Node;
  arguments?: readonly Node[];
  operatorToken?: Node;
  parent?: Node;
  getStart(file?: SourceFile): number;
  getText(file?: SourceFile): string;
}
interface SourceFile extends Node {
  getLineAndCharacterOfPosition(at: number): { line: number };
}
const ts = jest.requireActual<{
  createSourceFile(name: string, text: string, target: number, setParents: boolean, kind: number): SourceFile;
  forEachChild(node: Node, visit: (child: Node) => void): void;
  ScriptTarget: { Latest: number };
  ScriptKind: { TS: number; TSX: number };
  SyntaxKind: {
    JsxText: number;
    JsxAttribute: number;
    JsxElement: number;
    JsxSelfClosingElement: number;
    JsxFragment: number;
    StringLiteral: number;
    NoSubstitutionTemplateLiteral: number;
    TemplateHead: number;
    TemplateMiddle: number;
    TemplateTail: number;
    JsxExpression: number;
    CallExpression: number;
    BinaryExpression: number;
    ElementAccessExpression: number;
    ObjectLiteralExpression: number;
    PropertyAssignment: number;
    ShorthandPropertyAssignment: number;
  };
}>('typescript');

const SRC = join(__dirname, '..', '..');

/** A word: two letters at least, Latin or Arabic — not a « · », a « / », a figure. */
const WORD = /[A-Za-zÀ-ÿ؀-ۿ]{2,}/;

/** The product's name, the same in either language. */
const BRAND = new Set(['Chantia', 'chantia']);

/** The props a person reads or hears. */
const SHOWN = new Set(['accessibilityLabel', 'accessibilityHint', 'placeholder', 'label', 'title']);
/** The props that hold, in an object, what is read or heard — and those entries. */
const HOLDING = new Set(['options', 'accessibilityValue', 'screenOptions']);
const SHOWN_ENTRIES = new Set(['title', 'headerTitle', 'headerBackTitle', 'tabBarLabel', 'tabBarAccessibilityLabel', 'text']);
/** A comparison: its strings are values to test, not words to show. */
const COMPARING = new Set(['===', '!==', '==', '!=']);
/** What goes through a list to give JSX: its items are data. */
const ITERATING = new Set(['map', 'flatMap', 'forEach']);

const ALLOWED: { file: string; why: string }[] = [
  // The feed's screens are mockups, made-up data in French, until their API (ui-redesign-social-style).
  { file: 'features/feed/ui/feed-screen.tsx', why: 'Mockup of the feed, before its API.' },
  { file: 'features/feed/ui/post-card.tsx', why: 'Mockup of the feed, before its API.' },
  { file: 'features/feed/ui/post-screen.tsx', why: 'Mockup of the feed, before its API.' },
  { file: 'features/feed/ui/publish-screen.tsx', why: 'Mockup of the feed, before its API.' },
  { file: 'features/notifications/ui/notifications-screen.tsx', why: 'Mockup of the notifications, before their API.' },
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'node_modules' || name === 'test' ? [] : sources(path);
    }
    // The `.ts` too: a hook opens a window (`Alert.alert`) as well as a screen does.
    return /\.tsx?$/.test(name) && !/\.spec\.tsx?$/.test(name) ? [path] : [];
  });
}

/** The words written in the JSX of a source, each with its line. */
export function hardcoded(source: string, name = 'x.tsx'): { line: number; text: string }[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, name.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: { line: number; text: string }[] = [];
  const say = (node: Node, text: string) =>
    BRAND.has(text.trim()) ||
    found.push({ line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, text: text.trim() });
  const STRING = new Set([
    ts.SyntaxKind.StringLiteral,
    ts.SyntaxKind.NoSubstitutionTemplateLiteral,
    ts.SyntaxKind.TemplateHead,
    ts.SyntaxKind.TemplateMiddle,
    ts.SyntaxKind.TemplateTail,
  ]);
  const JSX = new Set([ts.SyntaxKind.JsxElement, ts.SyntaxKind.JsxSelfClosingElement, ts.SyntaxKind.JsxFragment]);
  /**
   * The strings of an expression that end up shown: the literals and the pieces
   * of a template — never an argument (`t('clé')`, `.join(' · ')`), a comparison
   * (`state === 'refused'`), an index (`row['key']`), nor JSX within, read on its own.
   */
  const words = (node: Node, inObject = false) => {
    if (STRING.has(node.kind)) {
      if (WORD.test(node.text ?? '')) {
        say(node, node.text!);
      }
      return;
    }
    if (JSX.has(node.kind) || node.kind === ts.SyntaxKind.ElementAccessExpression) {
      return;
    }
    if (node.kind === ts.SyntaxKind.CallExpression) {
      // `[…].map(…)`: what is gone through is data — keys — and what it gives is JSX, read on its own.
      if (ITERATING.has(node.expression?.name?.getText(file) ?? '')) {
        return;
      }
      words(node.expression!, inObject);
      return;
    }
    if (node.kind === ts.SyntaxKind.BinaryExpression && COMPARING.has(node.operatorToken!.getText(file))) {
      return;
    }
    if (node.kind === ts.SyntaxKind.ObjectLiteralExpression) {
      // In an object, only the entries read or heard: `{ title: 'Texte' }`, not `{ headerShown: false }`.
      ts.forEachChild(node, (entry) => {
        if (entry.kind === ts.SyntaxKind.PropertyAssignment && SHOWN_ENTRIES.has(entry.name?.getText(file) ?? '')) {
          words(entry.initializer!, true);
        }
      });
      return;
    }
    ts.forEachChild(node, (child) => words(child, inObject));
  };
  const visit = (node: Node) => {
    if (node.kind === ts.SyntaxKind.JsxText && WORD.test(node.text ?? '')) {
      say(node, node.text!);
    }
    const parentKind = node.parent?.kind;
    // A child in braces: `{online ? null : 'Hors réseau.'}`, `{`Liste lue à ${time}.`}`.
    if (node.kind === ts.SyntaxKind.JsxExpression && parentKind !== undefined && JSX.has(parentKind) && node.expression) {
      words(node.expression);
    }
    if (node.kind === ts.SyntaxKind.JsxAttribute && node.initializer) {
      const name = node.name?.getText(file) ?? '';
      const value = node.initializer.kind === ts.SyntaxKind.JsxExpression ? node.initializer.expression : node.initializer;
      if (value && (SHOWN.has(name) || HOLDING.has(name))) {
        words(value);
      }
    }
    // A window the person reads: `Alert.alert('Titre', 'Message')`.
    if (node.kind === ts.SyntaxKind.CallExpression && node.expression?.getText(file) === 'Alert.alert') {
      for (const argument of node.arguments ?? []) {
        words(argument);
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
      return ALLOWED.some((allowed) => allowed.file === file) ? [] : hardcoded(readFileSync(path, 'utf8'), file).map(({ line, text }) => `${file}:${line}  ${text}`);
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
    // In braces, as a child or a prop: a literal, a branch, a template.
    expect(hardcoded("const a = <AppText>{online ? null : 'Hors réseau.'}</AppText>;")).toHaveLength(1);
    expect(hardcoded('const a = <AppText>{`Liste lue à ${clock(keptAt)}.`}</AppText>;')).toHaveLength(1);
    expect(hardcoded('const a = <Pressable accessibilityLabel={`${name}, présent`} />;')).toHaveLength(1);
    expect(hardcoded("const a = <AppText>{[online ? null : 'Hors réseau.', kept].filter(Boolean).join(' ')}</AppText>;")).toHaveLength(1);
    // A window, a screen's title, a value said.
    expect(hardcoded("Alert.alert('Supprimer ?', 'Cette saisie sera perdue.');")).toHaveLength(2);
    expect(hardcoded("const a = <Stack.Screen options={{ title: 'Journal', headerShown: false }} />;")).toHaveLength(1);
    expect(hardcoded("const a = <View accessibilityValue={{ text: 'à moitié' }} />;")).toHaveLength(1);
    // Not shown: an argument, a comparison, an index, a sign, a style.
    expect(hardcoded("const a = <AppText>{t(`attendance.state.${said}`)}</AppText>;")).toEqual([]);
    expect(hardcoded("const a = <AppText>{[a, b].filter(Boolean).join(' · ')}</AppText>;")).toEqual([]);
    expect(hardcoded("const a = <AppText>{row.state === 'refused' ? t('a') : t('b')}</AppText>;")).toEqual([]);
    expect(hardcoded("const a = <AppText>{labels['present']}</AppText>;")).toEqual([]);
    expect(hardcoded("const a = <View>{(['present', 'absent'] as const).map((state) => <AppText key={state}>{t(state)}</AppText>)}</View>;")).toEqual([]);
    expect(hardcoded('const a = <AppText>{`${present} / ${total}`}</AppText>;')).toEqual([]);
    expect(hardcoded("const a = <AppText style={{ fontWeight: 'bold' }}>{t('a')}</AppText>;")).toEqual([]);
    expect(hardcoded("const a = <Stack.Screen options={{ title: t('screens.journal') }} />;")).toEqual([]);
    // Code around the JSX is not text.
    expect(hardcoded('const a = ok ? <View /> : null; const label = "Texte hors JSX";')).toEqual([]);
  });
});
