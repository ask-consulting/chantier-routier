import { siteToday } from '../costs/figures';
import type { IAttendancePosition, IPositionVerdict, ISitePoint, PositionReason, PositionVerdict } from '../interfaces/attendance-position.interface';

/** The bounds of docs/31, from one place: the API checks with them, the phone too before sending. */
export const POSITION_LIMITS = {
  /** Latitude and longitude rounded to 4 decimals (about 11 m) before anything is worked out. */
  coordinateDecimals: 4,
  /** A declared accuracy above this — or above the radius — concludes nothing. */
  accuracyMaxM: 500,
  /** How far `at` may be ahead of the server's clock, in ms. */
  aheadMaxMs: 30_000,
  /** How far `at` may be behind the server's clock, in ms. */
  behindMaxMs: 120_000,
  radiusDefaultM: 300,
  radiusMinM: 50,
  radiusMaxM: 5000,
  /** The distance kept, to the nearest step. */
  distanceStepM: 50,
  /** Beyond this many radii, only « beyond » is kept. */
  distanceCapFactor: 10,
} as const;

const KEYS = ['lat', 'lng', 'accuracyM', 'at'] as const;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * The position's shape, exactly: its four fields and `mocked` at most, each
 * within its bounds. The phone sends `null` rather than a position that fails
 * it; the API refuses one with a 400 on `position`.
 */
export function isPositionShape(value: unknown): value is IAttendancePosition {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (!KEYS.every((key) => keys.includes(key)) || keys.some((key) => !(KEYS as readonly string[]).includes(key) && key !== 'mocked')) {
    return false;
  }
  const { lat, lng, accuracyM, at, mocked } = record;
  return (
    finite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    finite(lng) &&
    lng >= -180 &&
    lng <= 180 &&
    finite(accuracyM) &&
    accuracyM > 0 &&
    typeof at === 'string' &&
    ISO.test(at) &&
    !Number.isNaN(Date.parse(at)) &&
    (mocked === undefined || typeof mocked === 'boolean')
  );
}

const round = (value: number, decimals: number): number => Math.round(value * 10 ** decimals) / 10 ** decimals;

/** The position as it is worked out with: coordinates to 4 decimals. Done again by the server, whatever the phone did. */
export function roundedPosition(position: IAttendancePosition): IAttendancePosition {
  const { coordinateDecimals } = POSITION_LIMITS;
  return { ...position, lat: round(position.lat, coordinateDecimals), lng: round(position.lng, coordinateDecimals) };
}

/** The mean Earth radius, in metres (IUGG). */
const EARTH_M = 6_371_008.8;
const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** The great-circle distance between two points, in metres (haversine). */
export function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Rules 6 to 9 of docs/31 §4.2, on the exact distance: the declared accuracy
 * never makes a far position « inside » — it only keeps from concluding when
 * doubt is allowed.
 */
export function distanceVerdict(distanceM: number, accuracyM: number, radiusM: number): { verdict: PositionVerdict; reason: PositionReason | null } {
  if (accuracyM > Math.min(radiusM, POSITION_LIMITS.accuracyMaxM)) {
    return { verdict: 'unknown', reason: 'imprecise' };
  }
  if (distanceM <= radiusM) {
    return { verdict: 'inside', reason: null };
  }
  if (distanceM - accuracyM > radiusM) {
    return { verdict: 'outside', reason: null };
  }
  return { verdict: 'unknown', reason: 'imprecise' };
}

const inRange = (value: number, low: number, high: number): boolean => Number.isFinite(value) && value >= low && value <= high;

/**
 * The verdict of a validation's position (docs/31 §4.2), worked out by the
 * server alone, on its own clock at reception: the rules in order, the first
 * that holds wins. It says where the phone was when the roll call was
 * validated, not during the day. Never a coordinate in what it returns.
 *
 * It holds on its own, refusing by default — `unknown`, never « inside »:
 * - a position that fails `isPositionShape` is taken as none (`noPosition`);
 * - a site point or a radius that is not one — not finite, or a radius out of
 *   50 to 5 000 m — as no site point (`noSitePoint`);
 * - a clock that cannot be read, `at` or the reception, as `stale`.
 *
 * The distance is kept only when the verdict rests on it: `null` for
 * `notToday`, `noSitePoint`, `mocked` and `stale` (§4.3).
 */
export function positionVerdict(
  position: IAttendancePosition | null,
  sitePoint: ISitePoint | null,
  radiusM: number,
  receivedAt: Date,
  rollCallDate: string,
): IPositionVerdict {
  const { aheadMaxMs, behindMaxMs, distanceStepM, distanceCapFactor, radiusMinM, radiusMaxM } = POSITION_LIMITS;
  // The radius worked with, as kept: one that is not a number is kept as 0, never as Infinity.
  const radiusKept = Number.isFinite(radiusM) ? radiusM : 0;
  const unknown = (reason: PositionReason, accuracyM: number | null): IPositionVerdict => ({
    verdict: 'unknown',
    reason,
    distanceM: null,
    distanceCapped: false,
    accuracyM,
    radiusM: radiusKept,
  });
  if (position === null || !isPositionShape(position)) {
    return unknown('noPosition', null);
  }
  const accuracyM = Math.round(position.accuracyM);
  const received = receivedAt.getTime();
  if (!Number.isFinite(received)) {
    return unknown('stale', accuracyM);
  }
  if (rollCallDate !== siteToday(receivedAt)) {
    return unknown('notToday', accuracyM);
  }
  const pointOk = sitePoint !== null && inRange(sitePoint.latitude, -90, 90) && inRange(sitePoint.longitude, -180, 180);
  if (!pointOk || !inRange(radiusM, radiusMinM, radiusMaxM)) {
    return unknown('noSitePoint', accuracyM);
  }
  if (position.mocked === true) {
    return unknown('mocked', accuracyM);
  }
  // The expression of `at` does not check the calendar (`Date.parse` takes « 02-30 »): no matter, the instant it gives is what is compared.
  const lag = received - Date.parse(position.at);
  if (!Number.isFinite(lag) || lag < -aheadMaxMs || lag > behindMaxMs) {
    return unknown('stale', accuracyM);
  }
  const exact = haversineM(roundedPosition(position), { lat: sitePoint.latitude, lng: sitePoint.longitude });
  const cap = distanceCapFactor * radiusM;
  return {
    ...distanceVerdict(exact, position.accuracyM, radiusM),
    // Rounded, never past the cap: a radius off the step (303 m, a cap of 3 030 m) must not keep 3 050 m uncapped.
    distanceM: exact > cap ? cap : Math.min(Math.round(exact / distanceStepM) * distanceStepM, cap),
    distanceCapped: exact > cap,
    accuracyM,
    radiusM,
  };
}
