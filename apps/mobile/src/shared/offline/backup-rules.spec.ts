import { Platform } from 'react-native';
import appJson from '../../../app.json';
import { photoUri } from './photo-store';

// The config plugin is plain Node, run by Expo at build time.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const plugin = require('../../../plugins/with-device-transfer-rules') as {
  RULES_XML: string;
  setRules(manifest: unknown): { manifest: { application: { $: Record<string, string> }[] } };
};

describe('what leaves the phone with it', () => {
  it('nothing, neither in a cloud backup nor in a transfer to another phone (Android 12 and later)', () => {
    for (const section of ['cloud-backup', 'device-transfer']) {
      const rules = new RegExp(`<${section}>([\\s\\S]*?)</${section}>`).exec(plugin.RULES_XML)?.[1] ?? '';
      expect(rules).not.toContain('<include');
      for (const domain of ['database', 'sharedpref', 'file', 'root', 'external']) {
        expect(rules).toContain(`<exclude domain="${domain}" path="."/>`);
      }
    }
  });

  it('points the manifest at these rules, and leaves the backup off', () => {
    const manifest = plugin.setRules({ manifest: { application: [{ $: { 'android:name': '.MainApplication' } }] } });
    expect(manifest.manifest.application[0]?.$['android:dataExtractionRules']).toBe('@xml/chantia_data_extraction_rules');

    const { android, plugins, ios } = appJson.expo;
    expect(android.allowBackup).toBe(false);
    expect(ios.infoPlist.RCTAsyncStorageExcludeFromBackup).toBe(true);
    expect(plugins).toContain('./plugins/with-device-transfer-rules');
    // expo-secure-store's own rules would include its preferences: turned off.
    expect(plugins).toContainEqual(['expo-secure-store', expect.objectContaining({ configureAndroidBackup: false })]);
  });

  it('nor the photos of the notes waiting to be sent: under the rules on Android, in the caches on iOS', () => {
    // Android: the app's documents are the `file` domain, excluded above.
    const android = jest.replaceProperty(Platform, 'OS', 'android');
    expect(photoUri('u1', 'k1')).toMatch(/^file:\/\/\/documents\/chantia-photos\/u1\//);
    expect(plugin.RULES_XML).toContain('<exclude domain="file" path="."/>');
    android.restore();
    // iOS: the documents would go to iCloud; the caches never do.
    const ios = jest.replaceProperty(Platform, 'OS', 'ios');
    expect(photoUri('u1', 'k1')).toMatch(/^file:\/\/\/caches\/chantia-photos\/u1\//);
    ios.restore();
  });
});
