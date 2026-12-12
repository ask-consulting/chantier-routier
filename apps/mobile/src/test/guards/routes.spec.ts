/**
 * Every address the app opens has its screen: a route removed — the demo's
 * feed, its posts, its notifications — leaves no button that leads nowhere.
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
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) && !/\.spec\.tsx?$/.test(name) ? [path] : [];
  });

/** « (tabs)/menu.tsx » → « /menu »; a dynamic part is « * ». */
const routeOf = (file: string): string =>
  `/${file.replace(/\.tsx$/, '').split('/').filter((part) => !/^\(.*\)$/.test(part) && part !== 'index').map((part) => (part.startsWith('[') ? '*' : part)).join('/')}`;
const ROUTES = new Set(files(join(SRC, 'app')).map((file) => relative(join(SRC, 'app'), file)).filter((file) => !/(^|\/)(_layout|\+)/.test(file)).map(routeOf));

/** The addresses written in a source: given to the router, a link, a list of tiles — without what follows « ? ». */
export function addresses(source: string): string[] {
  return [...source.matchAll(/(?:\b(?:push|replace|navigate|dismissTo)\(\s*|\b(?:href|pathname)(?:=\{?|:)\s*)(['"`])(\/[^'"`]*)\1/g)].map((found) =>
    found[2]!.replace(/\?.*$/, '').replace(/\$\{[^}]*\}|\[[^\]]*\]/g, '*').replace(/(.)\/$/, '$1'),
  );
}

describe('the app’s addresses', () => {
  it('each lead to a screen', () => {
    const found = files(SRC).flatMap((path) => addresses(readFileSync(path, 'utf8')).map((address) => ({ file: relative(SRC, path), address })));
    expect(found.length).toBeGreaterThan(15);
    expect(found.filter(({ address }) => !ROUTES.has(address))).toEqual([]);
  });

  it('the demo’s are gone: the feed’s posts, « Publier », the notifications', () => {
    for (const gone of ['/posts/*', '/publish', '/notifications']) {
      expect(ROUTES.has(gone)).toBe(false);
    }
    expect(ROUTES.has('/menu')).toBe(true);
  });

  it('reads them however they are written', () => {
    expect(addresses("router.push('/publish'); { href: '/a' }; <Link href=\"/b?x=1\" />; router.push({ pathname: '/c/[id]' }); router.replace(`/d/${id}`)")).toEqual(['/publish', '/a', '/b', '/c/*', '/d/*']);
  });
});
