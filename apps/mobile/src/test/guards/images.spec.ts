/**
 * An image read through a signed link is shown one way only: the rule is
 * ESLint's (`eslint-images.js`), run with `pnpm lint`. Here: that it catches
 * every way of writing it, that it is on, and that the one way stays what it is.
 */
// Node's and ESLint's own modules, typed here only: the app's tsconfig leaves Node's types out.
const { readdirSync, readFileSync, statSync } = jest.requireActual<{
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean };
}>('fs');
const { join } = jest.requireActual<{ join(...parts: string[]): string }>('path');
const { Linter } = jest.requireActual<{ Linter: new () => { verify(code: string, config: object): { ruleId: string | null; message: string }[] } }>('eslint');
declare const __dirname: string;

const ROOT = join(__dirname, '..', '..', '..');
const images = jest.requireActual<{ ways: string[]; rules: Record<string, unknown> }>('../../../eslint-images');
const refused = (code: string): number => {
  const found = new Linter().verify(code, { languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } }, rules: images.rules });
  // A sample that does not parse proves nothing.
  expect(found.filter((one) => one.ruleId === null)).toEqual([]);
  return found.length;
};
const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : /\.tsx?$/.test(name) ? [path] : [];
  });

describe('an image is shown by RemotePhoto or TakenPhoto only', () => {
  it.each([
    "import { Image } from 'expo-image';",
    'import { Image } from "expo-image";',
    "import * as Pictures from 'expo-image';",
    "import { Image as Pic } from 'expo-image';",
    "export { Image } from 'expo-image';",
    "import { Image } from 'react-native';",
    "import { View, Image as Pic } from 'react-native';",
    "import { ImageBackground } from 'react-native';",
    "import * as RN from 'react-native'; const a = <RN.Image />;",
    "import RN from 'react-native';",
    "export { Image } from 'react-native';",
    "const a = import('expo-image');",
    'const a = import("react-native");',
    "const { Image } = require('expo-image');",
    "const { Image } = require('react-native');",
    "import { Animated } from 'react-native'; const a = <Animated.Image source={b} />;",
    "import { Animated } from 'react-native'; const a = createElement(Animated.Image, b);",
    "import { Animated } from 'react-native'; const a = createElement(Animated['Image'], b);",
  ])('refuses %s', (code) => {
    expect(refused(code)).toBeGreaterThan(0);
  });

  it.each(["import { View, StyleSheet } from 'react-native';", "import * as ImagePicker from 'expo-image-picker'; ImagePicker.launchCameraAsync();", "import { manipulateAsync } from 'expo-image-manipulator';"])('lets %s through', (code) => {
    expect(refused(code)).toBe(0);
  });

  it('is on for every source but those two, and no line turns it off', () => {
    const config = jest.requireActual<{ files?: string[]; ignores?: string[]; rules?: Record<string, unknown> }[]>('../../../eslint.config');
    const on = config.filter((one) => one.rules?.['no-restricted-imports'] !== undefined);
    expect(on).toEqual([{ files: ['src/**/*.{ts,tsx}'], ignores: ['**/*.spec.{ts,tsx}', 'src/test/**', 'src/shared/ui/remote-photo.tsx', 'src/shared/ui/taken-photo.tsx'], rules: images.rules }]);
    const off = sources(join(ROOT, 'src')).filter((path) => !path.includes('/test/guards/') && /eslint-disable(.*no-restricted|(-next)?(-line)?\s*(\*\/|$))/m.test(readFileSync(path, 'utf8')));
    expect(off).toEqual([]);
  });

  it('keeps no copy of an image read through a link, and no caller can ask for one', () => {
    const way = readFileSync(join(ROOT, 'src/shared/ui/remote-photo.tsx'), 'utf8');
    expect(way).toContain('cachePolicy="none"');
    expect(way).toContain("Pick<ImageProps, 'style' | 'contentFit' | 'onError'>");
  });
});
