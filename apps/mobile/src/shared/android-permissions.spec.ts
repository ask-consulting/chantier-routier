import { ROLL_CALL_POSITION_READY } from '@/features/attendance/position/ready';
import appJson from '../../app.json';

/** What the Android binary declares (docs/31 §3): only what the app uses, nothing in the background. */
describe('the permissions the Android binary declares', () => {
  const { android, plugins } = appJson.expo;
  const blocked = android.blockedPermissions as string[];

  it('never the position in the background, nor a location service', () => {
    expect(blocked).toEqual(expect.arrayContaining(['android.permission.ACCESS_BACKGROUND_LOCATION', 'android.permission.FOREGROUND_SERVICE_LOCATION']));
    expect(plugins).toContainEqual([
      'expo-location',
      expect.objectContaining({
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        motionUsagePermission: false,
        locationFullAccuracyPermission: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
        isAndroidMotionActivityEnabled: false,
      }),
    ]);
  });

  it('the position itself only once the roll call reads it: blocked while its flag is closed, given back with it', () => {
    const declared = ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION'].filter((name) => !blocked.includes(`android.permission.${name}`));
    expect(declared).toEqual(ROLL_CALL_POSITION_READY ? ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION'] : []);
  });

  it('neither drawing over other apps, nor reading the phone’s storage or photos, whatever a library asks for: a photo comes from the camera', () => {
    expect(blocked).toEqual(
      expect.arrayContaining(['SYSTEM_ALERT_WINDOW', 'READ_EXTERNAL_STORAGE', 'READ_MEDIA_IMAGES', 'READ_MEDIA_VIDEO', 'READ_MEDIA_VISUAL_USER_SELECTED'].map((name) => `android.permission.${name}`)),
    );
  });

  it('keeps writing to storage: the camera needs it under Android 10 (expo-image-picker), and the app runs from Android 7', () => {
    expect(blocked).not.toContain('android.permission.WRITE_EXTERNAL_STORAGE');
  });
});
