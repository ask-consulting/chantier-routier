// Node's own modules, typed here only: the app's tsconfig leaves Node's types out.
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('fs');
const { join } = jest.requireActual<{ join(...parts: string[]): string }>('path');
declare const __dirname: string;

type Plugin = string | [string, Record<string, unknown>];

/**
 * Right to left, said in the app's config (docs/11). A build allows it by
 * default, but Expo Go reads only the public manifest — and `expo-localization`
 * writes `extra.supportsRTL` there only when the option is given. Left out,
 * Arabic stays left to right in Expo Go, and `forceRTL` does nothing.
 */
describe('right to left, in the app’s config (the guard)', () => {
  const plugins = (JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'app.json'), 'utf8')) as { expo: { plugins: Plugin[] } }).expo.plugins;
  const localization = plugins.find((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === 'expo-localization');

  it('says supportsRTL in so many words, so that Expo Go gets it too', () => {
    expect(Array.isArray(localization) && localization[1]).toMatchObject({ supportsRTL: true });
  });

  it('never forces it: the direction follows the language', () => {
    expect(Array.isArray(localization) && localization[1].forcesRTL).not.toBe(true);
  });
});
