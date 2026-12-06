const fs = require('fs');
const path = require('path');
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

/**
 * Android 12 and later: `allowBackup: false` stops the cloud backup, not the
 * transfer from one phone to another. These rules say it in both: nothing of
 * the app leaves the phone — not the roll call kept offline (AsyncStorage's
 * databases, RKStorage and AsyncStorage), not the session (SecureStore's
 * preferences), not a file — the photos of the delivery notes waiting to be
 * sent included. expo-secure-store's own rules are turned off in
 * app.json (`configureAndroidBackup: false`), so that only these apply.
 */
const RULES = 'chantia_data_extraction_rules';
const NOTHING = ['database', 'sharedpref', 'file', 'root', 'external']
  .map((domain) => `    <exclude domain="${domain}" path="."/>`)
  .join('\n');
const RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
${NOTHING}
  </cloud-backup>
  <device-transfer>
${NOTHING}
  </device-transfer>
</data-extraction-rules>
`;

function setRules(manifest) {
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  application.$['android:dataExtractionRules'] = `@xml/${RULES}`;
  return manifest;
}

const withDeviceTransferRules = (config) => {
  config = withAndroidManifest(config, (current) => {
    setRules(current.modResults);
    return current;
  });
  return withDangerousMod(config, [
    'android',
    async (current) => {
      const folder = path.join(current.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, `${RULES}.xml`), RULES_XML);
      return current;
    },
  ]);
};

module.exports = withDeviceTransferRules;
module.exports.RULES_XML = RULES_XML;
module.exports.setRules = setRules;
