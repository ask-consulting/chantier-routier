import { ROLL_CALL_POSITION_READY } from '@/features/attendance/position/ready';

const { execFileSync } = jest.requireActual<{ execFileSync(file: string, args: string[], options: object): string }>('child_process');

interface InfoPlist {
  NSAppTransportSecurity: Record<string, unknown>;
  NSLocationWhenInUseUsageDescription?: string;
  NSCameraUsageDescription: string;
}

/**
 * What iOS is told, as Expo works it out — plugins and defaults included,
 * app.json alone does not say it. No build: the configuration only.
 */
describe('the Info.plist Expo computes', () => {
  let plist: InfoPlist;
  let texts: Record<string, { ios: Record<string, string> }>;
  beforeAll(() => {
    // Its own limit: it holds the process, and Jest's could not stop it.
    const computed = execFileSync('npx', ['--no-install', 'expo', 'config', '--type', 'introspect', '--json'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000 });
    const config = JSON.parse(computed) as { ios: { infoPlist: InfoPlist } };
    plist = config.ios.infoPlist;
    texts = { fr: jest.requireActual('../../locales/fr.json'), ar: jest.requireActual('../../locales/ar.json') };
  }, 60_000);

  it('HTTPS only — the local network aside, for Metro and an API on the developer’s computer', () => {
    expect(plist.NSAppTransportSecurity).toEqual({ NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true });
  });

  it('the position is asked by no text while its flag is closed, given back in each language with it', () => {
    const asked = [plist.NSLocationWhenInUseUsageDescription, ...Object.values(texts).map(({ ios }) => ios.NSLocationWhenInUseUsageDescription)];
    expect(asked.map((said) => said !== undefined)).toEqual([ROLL_CALL_POSITION_READY, ROLL_CALL_POSITION_READY, ROLL_CALL_POSITION_READY]);
    expect(Object.keys(plist).filter((key) => /^NSLocation|^NSMotion/.test(key))).toHaveLength(ROLL_CALL_POSITION_READY ? 1 : 0);
  });

  it('the camera is asked in each language', () => {
    expect(plist.NSCameraUsageDescription).toBe(texts.fr!.ios.NSCameraUsageDescription);
    expect(texts.ar!.ios.NSCameraUsageDescription).toBeTruthy();
  });
});
