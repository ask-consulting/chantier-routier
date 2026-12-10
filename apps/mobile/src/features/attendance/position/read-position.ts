import { isPositionShape, roundedPosition, type IAttendancePosition } from '@chantia/shared';

/** The longest a reading may take: past it, the validation goes without a position. */
export const POSITION_READ_MS = 10_000;

/** What expo-location gives, as far as it is read here. */
export interface ReadLocation {
  coords: { latitude: number; longitude: number; accuracy: number | null };
  timestamp: number;
  mocked?: boolean;
}

/**
 * The position as sent: shaped by shared's very rule, coordinates on 4
 * decimals, `mocked` on Android only — iOS tells nothing. `null` when it is
 * not one: the validation never fails on a position.
 */
export function positionOf(location: ReadLocation, os: string): IAttendancePosition | null {
  if (!Number.isFinite(location.timestamp)) {
    return null;
  }
  const position = {
    lat: location.coords.latitude,
    lng: location.coords.longitude,
    accuracyM: location.coords.accuracy ?? Number.NaN,
    at: new Date(location.timestamp).toISOString(),
    ...(os === 'android' ? { mocked: location.mocked === true } : {}),
  };
  return isPositionShape(position) ? roundedPosition(position) : null;
}

/**
 * One reading, while the app is in use — never in the background. The
 * permission is asked only when `ask` (the first validation), and only when
 * the system may still ask. Balanced accuracy, `POSITION_READ_MS` at most.
 * Whatever goes wrong — refused, off, too slow, the module missing — is
 * `null`, never an error.
 */
export async function readPosition(ask: boolean, os: string, timeoutMs: number = POSITION_READ_MS): Promise<IAttendancePosition | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Loaded only here, behind the switch: on a binary built before the native module, loading throws and is caught below.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Location = require('expo-location') as typeof import('expo-location');
    let permission = await Location.getForegroundPermissionsAsync();
    if (!permission.granted && ask && permission.canAskAgain) {
      permission = await Location.requestForegroundPermissionsAsync();
    }
    if (!permission.granted) {
      return null;
    }
    const late = new Promise<null>((done) => {
      timer = setTimeout(() => done(null), timeoutMs);
    });
    const location = await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), late]);
    return location ? positionOf(location, os) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
