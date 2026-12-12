// Node's own modules, typed here only: the app's tsconfig leaves Node's types out.
const { readdirSync, readFileSync, statSync } = jest.requireActual<{
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean };
}>('fs');
const { join } = jest.requireActual<{ join(...parts: string[]): string }>('path');
declare const __dirname: string;

const ROOT = join(__dirname, '..', '..', '..');
const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'node_modules' ? [] : sources(path);
    }
    return /\.(ts|tsx)$/.test(name) && !/\.spec\.tsx?$/.test(name) ? [path] : [];
  });

const ONE_WAY = 'src/shared/ui/remote-photo.tsx';

/**
 * What shows an image otherwise than `RemotePhoto`: `expo-image` itself, or
 * React Native's `Image` on anything but the photo just taken (`photo.uri`),
 * still on the phone. A link the API signed comes as `url`, or on its own.
 */
export function shownOtherwise(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const library = code.match(/from 'expo-image'|require\('expo-image'\)|ImageBackground|Image\.(prefetch|getSize)/g) ?? [];
  const images = code.match(/<(Animated\.)?Image\b[^>]*/g) ?? [];
  return [...library, ...images.filter((image) => !/source=\{\{ uri: photo\.uri \}\}/.test(image))];
}

describe('an image read through a signed link is shown one way only, without an image cache', () => {
  it('no source of the app shows one otherwise', () => {
    const found = sources(join(ROOT, 'src'))
      .map((path) => path.slice(ROOT.length + 1))
      .filter((path) => path !== ONE_WAY)
      .flatMap((path) => shownOtherwise(readFileSync(join(ROOT, path), 'utf8')).map((what) => `${path}: ${what}`));
    expect(found).toEqual([]);
  });

  it('that way asks for no cache, and no caller can ask for another', () => {
    const way = readFileSync(join(ROOT, ONE_WAY), 'utf8');
    expect(way).toContain('cachePolicy="none"');
    expect(way).toContain("Pick<ImageProps, 'style' | 'contentFit' | 'onError'>");
  });

  it('the rule catches what it is for, and lets the photo just taken through', () => {
    expect(shownOtherwise("import { Image } from 'expo-image';")).toHaveLength(1);
    expect(shownOtherwise('<Image key={photo.fileId} source={{ uri: photo.url }} />')).toHaveLength(1);
    expect(shownOtherwise('<Image source={{ uri: link.data }} />')).toHaveLength(1);
    expect(shownOtherwise('<Image source={source} />')).toHaveLength(1);
    expect(shownOtherwise('<ImageBackground source={{ uri: photo.uri }}>')).toHaveLength(1);
    expect(shownOtherwise('<Image source={{ uri: photo.uri }} style={styles.thumb} />')).toEqual([]);
  });
});
