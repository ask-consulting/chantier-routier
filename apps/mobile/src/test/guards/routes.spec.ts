import { Locale } from '@chantia/shared';
import { translate } from '@/shared/i18n/i18n';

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

  it('no list of the app’s screens is served: expo-router’s own is off', () => {
    const { plugins } = (JSON.parse(readFileSync(join(SRC, '..', 'app.json'), 'utf8')) as { expo: { plugins: unknown[] } }).expo;
    expect(plugins).toContainEqual(['expo-router', { sitemap: false }]);
    expect(plugins).not.toContain('expo-router');
  });

  it('the demo’s are gone: the feed’s posts, « Publier », the notifications', () => {
    for (const gone of ['/posts/*', '/publish', '/notifications']) {
      expect(ROUTES.has(gone)).toBe(false);
    }
    expect(ROUTES.has('/menu')).toBe(true);
  });

  it('each screen is declared under the session’s guard — but the two opened without one', () => {
    const layout = readFileSync(join(SRC, 'app', '_layout.tsx'), 'utf8');
    const names = (block: string) => [...block.matchAll(/<Stack\.Screen\s+name="([^"]+)"/g)].map((found) => found[1]!);
    const [, without, within] = /<Stack\.Protected guard=\{!signedIn\}>(.*?)<\/Stack\.Protected>.*?<Stack\.Protected guard=\{signedIn\}>(.*?)<\/Stack\.Protected>/s.exec(layout)!;
    expect(names(without!)).toEqual(['sign-in', 'invitation']);
    const screens = files(join(SRC, 'app')).map((file) => relative(join(SRC, 'app'), file).replace(/\.tsx$/, ''));
    const own = screens.filter((name) => name !== '_layout' && !name.startsWith('(tabs)/') && !names(without!).includes(name));
    expect(own.length).toBeGreaterThan(25);
    expect(names(within!).sort()).toEqual(['(tabs)', ...own].sort());
    // Its title said in both languages: a key missing comes back as itself.
    const titles = [...layout.matchAll(/title: t\('([^']+)'\)/g)].map((found) => found[1]!);
    expect(titles.length).toBeGreaterThan(25);
    expect(titles.filter((key) => translate(Locale.FRENCH, key) === key || translate(Locale.ARABIC, key) === key)).toEqual([]);
  });

  it('reads them however they are written', () => {
    expect(addresses("router.push('/publish'); { href: '/a' }; <Link href=\"/b?x=1\" />; router.push({ pathname: '/c/[id]' }); router.replace(`/d/${id}`)")).toEqual(['/publish', '/a', '/b', '/c/*', '/d/*']);
  });
});
