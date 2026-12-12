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

/** What would put a photo in the phone's gallery, where any app and any backup reads it. */
export const GALLERY = /expo-media-library|MediaLibrary|saveToLibraryAsync|saveToPhotos|CameraRoll|createAssetAsync/;

/** What would open it to read: a photo comes from the camera, and the privacy page says so. */
const OPENS_GALLERY = /launchImageLibraryAsync/;

describe('a photo never goes to the phone’s gallery (docs/36 §7)', () => {
  it('no source of the app writes there — an injury photo stays in the app, then goes', () => {
    const found = [...sources(join(ROOT, 'src')), ...sources(join(ROOT, 'plugins'))]
      .filter((path) => GALLERY.test(readFileSync(path, 'utf8')))
      .map((path) => path.slice(ROOT.length + 1));
    expect(found).toEqual([]);
  });

  it('nor is the gallery opened to pick one: its permission is declared nowhere', () => {
    const found = sources(join(ROOT, 'src'))
      .filter((path) => OPENS_GALLERY.test(readFileSync(path, 'utf8')))
      .map((path) => path.slice(ROOT.length + 1));
    expect(found).toEqual([]);
  });

  it('nor is it a dependency, nor asked for in the app’s permissions', () => {
    const pkg = readFileSync(join(ROOT, 'package.json'), 'utf8');
    const app = readFileSync(join(ROOT, 'app.json'), 'utf8');
    expect(pkg).not.toMatch(/expo-media-library|camera-roll/);
    expect(app).not.toMatch(/expo-media-library|WRITE_EXTERNAL_STORAGE|NSPhotoLibraryAddUsageDescription/);
  });

  it('the rule catches what it is for', () => {
    expect(GALLERY.test("import * as MediaLibrary from 'expo-media-library';")).toBe(true);
    expect(GALLERY.test('await MediaLibrary.saveToLibraryAsync(uri);')).toBe(true);
  });
});
