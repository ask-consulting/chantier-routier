/**
 * What a screen reader needs from every screen, checked on the sources:
 *
 * - a `Pressable` says what it is (`accessibilityRole`);
 * - one with no text to read says its name (`accessibilityLabel`) — an icon alone is silent;
 * - nothing pressable inside what is read in one go: on iOS an `accessible`
 *   parent — a `View accessible`, a `Pressable`, anything pressed — hides the
 *   buttons it holds (#342). Pressable: the kit's controls, and any tag given
 *   `onPress` (a `WorksiteChoice`, a `Text onPress`).
 *
 * The JSX is read by the TypeScript compiler, JSX given to a prop included
 * (`action={<Button />}`). Exceptions are listed by hand, each with why, and
 * each must still point at a line that exists — emptied PR after PR.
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
  name?: Node;
  tagName?: Node;
  openingElement?: Node;
  attributes?: Node;
  properties?: readonly Node[];
  initializer?: Node;
  expression?: Node;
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
  ScriptKind: { TSX: number };
  SyntaxKind: { JsxElement: number; JsxSelfClosingElement: number; JsxAttribute: number; JsxAttributes: number; JsxExpression: number; FalseKeyword: number; CallExpression: number; Identifier: number };
}>('typescript');

const SRC = join(__dirname, '..', '..');
/** What a finger presses, by the names the app gives them — and any tag given `onPress`. */
const PRESSABLE = new Set(['Pressable', 'Button', 'Switch', 'TextInput', 'Field', 'Chip']);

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

export function problems(file: string, source: string): string[] {
  const tree = ts.createSourceFile('x.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = source.split('\n');
  const found: string[] = [];
  const say = (node: Node, what: string) => {
    const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
    if (!ALLOWED.some((allowed) => allowed.file === file && allowed.line.test(lines[line - 1] ?? ''))) {
      found.push(`${file}:${line}  ${what}`);
    }
  };
  const opening = (node: Node) => (node.kind === ts.SyntaxKind.JsxElement ? node.openingElement! : node);
  const attribute = (node: Node, name: string) =>
    opening(node).attributes?.properties?.find((property) => property.kind === ts.SyntaxKind.JsxAttribute && property.name?.getText(tree) === name);
  /** `accessible`, `accessible={true}` — never `accessible={false}`. */
  const isSet = (node: Node, name: string) => {
    const found = attribute(node, name);
    return found !== undefined && found.initializer?.expression?.kind !== ts.SyntaxKind.FalseKeyword;
  };
  /** A text to read inside: an `AppText`, a `Text`, a `t(…)` — among the children, never in a prop (`accessibilityHint={t(…)}` names nothing). */
  const holdsText = (node: Node): boolean => {
    let text = false;
    const look = (child: Node) => {
      if (text || child.kind === ts.SyntaxKind.JsxAttributes) {
        return;
      }
      if (child.kind === ts.SyntaxKind.JsxElement || child.kind === ts.SyntaxKind.JsxSelfClosingElement) {
        const tag = opening(child).tagName!.getText(tree);
        text = tag === 'AppText' || tag === 'Text';
      }
      if (child.kind === ts.SyntaxKind.CallExpression && child.expression?.getText(tree) === 't') {
        text = true;
      }
      ts.forEachChild(child, look);
    };
    ts.forEachChild(node, look);
    return text;
  };

  const visit = (node: Node, grouped: boolean) => {
    if (node.kind !== ts.SyntaxKind.JsxElement && node.kind !== ts.SyntaxKind.JsxSelfClosingElement) {
      ts.forEachChild(node, (child) => visit(child, grouped));
      return;
    }
    const tag = opening(node).tagName!.getText(tree);
    const pressable = PRESSABLE.has(tag) || attribute(node, 'onPress') !== undefined;
    if (tag === 'Pressable' && !attribute(node, 'accessibilityRole')) {
      say(node, 'a Pressable with no accessibilityRole');
    }
    if (tag === 'Pressable' && !attribute(node, 'accessibilityLabel') && !holdsText(node)) {
      say(node, 'a Pressable with no text to read, and no accessibilityLabel');
    }
    if (pressable && grouped) {
      say(node, `a ${tag} inside what is read in one go: hidden on iOS`);
    }
    const groups = grouped || tag === 'Pressable' || attribute(node, 'onPress') !== undefined || (tag === 'View' && isSet(node, 'accessible'));
    ts.forEachChild(node, (child) => visit(child, groups));
  };
  visit(tree, false);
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
    expect(problems('x.tsx', 'const a = <Pressable onPress={go}><Icon /></Pressable>;')).toHaveLength(2);
    expect(problems('x.tsx', 'const a = <Pressable accessibilityRole="button" onPress={go}><AppText>{t("a")}</AppText></Pressable>;')).toEqual([]);
    // A button in the block read in one go — and beside it, as it should be.
    expect(problems('x.tsx', 'const a = <View accessible accessibilityLabel="a"><AppText>a</AppText><Button onPress={go}>b</Button></View>;')).toHaveLength(1);
    expect(problems('x.tsx', 'const a = <><View accessible accessibilityLabel="a"><AppText>a</AppText></View><Button onPress={go}>b</Button></>;')).toEqual([]);
    expect(problems('x.tsx', 'const a = <View accessible={false}><Button onPress={go}>b</Button></View>;')).toEqual([]);
    // A `>` inside an attribute never ends the tag.
    expect(problems('x.tsx', 'const a = <Pressable accessibilityRole="button" accessibilityLabel="a" onPress={() => a > b}><Button>c</Button></Pressable>;')).toHaveLength(1);
    // A t() in a prop is no text to read: a hint names nothing.
    expect(problems('x.tsx', 'const a = <Pressable accessibilityRole="button" accessibilityHint={t("h")} onPress={go}><Icon /></Pressable>;')).toHaveLength(1);
    expect(problems('x.tsx', 'const a = <Pressable accessibilityRole="button" onPress={go}><Icon />{t("a")}</Pressable>;')).toEqual([]);
    // JSX given to a prop is read too.
    expect(problems('x.tsx', 'const a = <Card action={<View accessible><Button onPress={go}>b</Button></View>} />;')).toHaveLength(1);
    // Anything given onPress is pressed: inside a group, and as a group.
    expect(problems('x.tsx', 'const a = <View accessible><WorksiteChoice onPress={go} /></View>;')).toHaveLength(1);
    expect(problems('x.tsx', 'const a = <View accessible><Text onPress={go}>b</Text></View>;')).toHaveLength(1);
    expect(problems('x.tsx', 'const a = <Row onPress={go}><Chip label="b" /></Row>;')).toHaveLength(1);
  });
});
