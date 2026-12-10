import { describe, expect, it } from 'vitest';
import type { IAttendancePosition } from '../interfaces/attendance-position.interface';
import { distanceVerdict, haversineM, isPositionShape, POSITION_LIMITS, positionVerdict, roundedPosition } from './position-rules';

// 2026-12-10 at 10:00 in Tunis (UTC+1, no summer time).
const RECEIVED = new Date('2026-12-10T09:00:00.000Z');
const TODAY = '2026-12-10';
const SITE = { latitude: 36.8, longitude: 10.18 };
/** North of the site by `degrees` of latitude, on 4 decimals: the distance is then worked out, never assumed. */
const north = (degrees: number, more: Partial<IAttendancePosition> = {}): IAttendancePosition => ({
  lat: Math.round((SITE.latitude + degrees) * 1e4) / 1e4,
  lng: SITE.longitude,
  accuracyM: 20,
  at: RECEIVED.toISOString(),
  ...more,
});
const distanceOf = (position: IAttendancePosition) => haversineM(position, { lat: SITE.latitude, lng: SITE.longitude });

describe('the position’s shape', () => {
  const good = { lat: 36.8, lng: 10.18, accuracyM: 12.5, at: '2026-12-10T09:00:00.000Z' };
  it('takes its four fields, and mocked', () => {
    expect(isPositionShape(good)).toBe(true);
    expect(isPositionShape({ ...good, mocked: false })).toBe(true);
    expect(isPositionShape({ ...good, at: '2026-12-10T10:00:00+01:00' })).toBe(true);
  });

  it.each([
    ['null', null],
    ['an array', [36.8, 10.18]],
    ['a field missing', { lat: 36.8, lng: 10.18, accuracyM: 12 }],
    ['a field more', { ...good, verdict: 'inside' }],
    ['a latitude past 90', { ...good, lat: 90.0001 }],
    ['a longitude past −180', { ...good, lng: -180.0001 }],
    ['a coordinate as text', { ...good, lat: '36.8' }],
    ['an infinite accuracy', { ...good, accuracyM: Infinity }],
    ['an accuracy of 0', { ...good, accuracyM: 0 }],
    ['a negative accuracy', { ...good, accuracyM: -5 }],
    ['a day without a time', { ...good, at: '2026-12-10' }],
    ['a date that is none', { ...good, at: '2026-13-40T09:00:00Z' }],
    ['mocked as text', { ...good, mocked: 'true' }],
  ])('refuses %s', (_case, value) => {
    expect(isPositionShape(value)).toBe(false);
  });

  it('takes the bounds themselves', () => {
    expect(isPositionShape({ ...good, lat: -90, lng: 180 })).toBe(true);
  });
});

describe('the distance’s rules (§4.2, rules 6 to 9), on a radius of 300 m', () => {
  it.each([
    [300, 50, 'inside', null],
    [301, 50, 'unknown', 'imprecise'],
    [350, 50, 'unknown', 'imprecise'],
    [351, 50, 'outside', null],
    // The accuracy at the bound concludes; a metre over does not.
    [100, 300, 'inside', null],
    [100, 301, 'unknown', 'imprecise'],
    // A far position with a large declared accuracy is never « inside ».
    [790, 499, 'unknown', 'imprecise'],
    [0, 0.5, 'inside', null],
  ])('%s m at %s m of accuracy: %s', (distance, accuracy, verdict, reason) => {
    expect(distanceVerdict(distance, accuracy, 300)).toEqual({ verdict, reason });
  });

  it('bounds the accuracy at 500 m, whatever the radius', () => {
    expect(distanceVerdict(100, 500, 5000)).toEqual({ verdict: 'inside', reason: null });
    expect(distanceVerdict(100, 501, 5000)).toEqual({ verdict: 'unknown', reason: 'imprecise' });
  });
});

describe('the verdict of a validation (§4.2), in order', () => {
  it('without a position: unknown, nothing worked out', () => {
    expect(positionVerdict(null, SITE, 300, RECEIVED, TODAY)).toEqual({ verdict: 'unknown', reason: 'noPosition', distanceM: null, distanceCapped: false, accuracyM: null, radiusM: 300 });
  });

  it('a day other than today on Tunis’s clock: unknown — even inside', () => {
    expect(positionVerdict(north(0), SITE, 300, RECEIVED, '2026-12-09')).toEqual({ verdict: 'unknown', reason: 'notToday', distanceM: null, distanceCapped: false, accuracyM: 20, radiusM: 300 });
  });

  it('today ends at midnight in Tunis, not in UTC', () => {
    const at = (iso: string) => north(0, { at: iso });
    // 23:59 in Tunis is still the 10th.
    expect(positionVerdict(at('2026-12-10T22:59:00.000Z'), SITE, 300, new Date('2026-12-10T22:59:00.000Z'), TODAY).verdict).toBe('inside');
    // 00:00 in Tunis is the 11th, though UTC still says the 10th.
    expect(positionVerdict(at('2026-12-10T23:00:00.000Z'), SITE, 300, new Date('2026-12-10T23:00:00.000Z'), TODAY).reason).toBe('notToday');
  });

  it('without the site’s point: unknown, no distance', () => {
    expect(positionVerdict(north(0), null, 300, RECEIVED, TODAY)).toEqual({ verdict: 'unknown', reason: 'noSitePoint', distanceM: null, distanceCapped: false, accuracyM: 20, radiusM: 300 });
  });

  it('a position the system says simulated: unknown — even inside', () => {
    expect(positionVerdict(north(0, { mocked: true }), SITE, 300, RECEIVED, TODAY)).toMatchObject({ verdict: 'unknown', reason: 'mocked', distanceM: null });
    expect(positionVerdict(north(0, { mocked: false }), SITE, 300, RECEIVED, TODAY).verdict).toBe('inside');
  });

  it.each([
    ['30 s ahead', 30_000, 'inside'],
    ['31 s ahead', 31_000, 'unknown'],
    ['2 min behind', -120_000, 'inside'],
    ['2 min and 1 s behind', -121_000, 'unknown'],
  ])('read %s of the server’s clock: %s', (_case, offset, verdict) => {
    const result = positionVerdict(north(0, { at: new Date(RECEIVED.getTime() + offset).toISOString() }), SITE, 300, RECEIVED, TODAY);
    expect(result.verdict).toBe(verdict);
    expect(result.reason).toBe(verdict === 'unknown' ? 'stale' : null);
    // Kept only when the verdict rests on it.
    expect(result.distanceM).toBe(verdict === 'unknown' ? null : 0);
  });

  it('works out the verdict on the exact distance — the value kept is rounded, never compared', () => {
    const position = north(0.0028, { accuracyM: 5 });
    const exact = distanceOf(position);
    expect(exact).toBeGreaterThan(305);
    expect(exact).toBeLessThan(325);
    // Kept as 300, under the radius of 305: still outside, on the exact distance.
    expect(positionVerdict(position, SITE, 305, RECEIVED, TODAY)).toEqual({ verdict: 'outside', reason: null, distanceM: 300, distanceCapped: false, accuracyM: 5, radiusM: 305 });
    // Within the doubt the accuracy gives: unknown, never inside.
    expect(positionVerdict({ ...position, accuracyM: exact - 305 + 1 }, SITE, 305, RECEIVED, TODAY)).toMatchObject({ verdict: 'unknown', reason: 'imprecise', distanceM: 300 });
  });

  it('keeps the accuracy to the metre, and concludes on the exact one', () => {
    const position = north(0.002, { accuracyM: 300.4 });
    expect(positionVerdict(position, SITE, 300, RECEIVED, TODAY)).toMatchObject({ verdict: 'unknown', reason: 'imprecise', accuracyM: 300 });
  });

  it('keeps the distance to the nearest 50 m', () => {
    const position = north(0.0011);
    const exact = distanceOf(position);
    expect(positionVerdict(position, SITE, 300, RECEIVED, TODAY).distanceM).toBe(Math.round(exact / 50) * 50);
    expect(positionVerdict(position, SITE, 300, RECEIVED, TODAY).distanceM! % 50).toBe(0);
  });

  it('caps the distance kept past ten radii, on the exact distance: at the bound, the value; a metre beyond, the bound alone', () => {
    const position = north(0.05);
    const exact = distanceOf(position);
    const atBound = positionVerdict(position, SITE, exact / 10, RECEIVED, TODAY);
    expect(atBound.distanceCapped).toBe(false);
    expect(atBound.distanceM).toBe(Math.round(exact / 50) * 50);
    const beyond = positionVerdict(position, SITE, (exact - 1) / 10, RECEIVED, TODAY);
    expect(beyond).toMatchObject({ verdict: 'outside', distanceCapped: true, distanceM: exact - 1 });
  });

  it('never keeps a rounded distance past the cap, when the radius is off the 50 m step', () => {
    const position = north(0.0502);
    const exact = distanceOf(position);
    const radius = (exact + 1) / 10;
    // The precondition: rounded to 50 m, the exact distance would pass the cap.
    expect(Math.round(exact / 50) * 50).toBeGreaterThan(exact + 1);
    expect(positionVerdict(position, SITE, radius, RECEIVED, TODAY)).toMatchObject({ distanceM: exact + 1, distanceCapped: false });
  });

  it('works out with the coordinates on 4 decimals, whatever the phone sent', () => {
    const sent: IAttendancePosition = { lat: 36.80004999, lng: 10.18004999, accuracyM: 10, at: RECEIVED.toISOString() };
    expect(roundedPosition(sent)).toMatchObject({ lat: 36.8, lng: 10.18 });
    expect(positionVerdict(sent, SITE, 300, RECEIVED, TODAY).distanceM).toBe(0);
    // Sent at 299.7 m, worked out at 300.2 m once rounded: the verdict is the rounded one's.
    const nearBound: IAttendancePosition = { lat: 36.8026951, lng: SITE.longitude, accuracyM: 0.1, at: RECEIVED.toISOString() };
    expect(distanceOf(nearBound)).toBeLessThan(300);
    expect(distanceOf(roundedPosition(nearBound))).toBeGreaterThan(300.1);
    expect(positionVerdict(nearBound, SITE, 300, RECEIVED, TODAY).verdict).toBe('outside');
  });

  it('never gives a coordinate back', () => {
    const result = positionVerdict(north(0.001), SITE, 300, RECEIVED, TODAY);
    expect(Object.keys(result).sort()).toEqual(['accuracyM', 'distanceCapped', 'distanceM', 'radiusM', 'reason', 'verdict']);
  });

  it('works out a known distance: 0.001° of latitude is about 111 m', () => {
    expect(haversineM({ lat: 0, lng: 0 }, { lat: 0.001, lng: 0 })).toBeCloseTo(111.195, 2);
    expect(haversineM({ lat: 36.8, lng: 10.18 }, { lat: 36.8, lng: 10.18 })).toBe(0);
  });

  describe('refuses by default: unknown, never inside', () => {
    it.each([
      ['a latitude that is not a number', { lat: Number.NaN }],
      ['a coordinate out of bounds', { lng: 200 }],
      ['an infinite accuracy', { accuracyM: Infinity }],
      ['a field more', { verdict: 'inside' }],
      ['a time that is none', { at: 'hier' }],
    ])('a position with %s is taken as none', (_case, more) => {
      const bad = { ...north(0), ...more } as IAttendancePosition;
      expect(positionVerdict(bad, SITE, 300, RECEIVED, TODAY)).toEqual({ verdict: 'unknown', reason: 'noPosition', distanceM: null, distanceCapped: false, accuracyM: null, radiusM: 300 });
    });

    it.each([
      ['infinite', Infinity, 0],
      ['not a number', Number.NaN, 0],
      ['under 50 m', 49, 49],
      ['over 5 000 m', 5001, 5001],
    ])('a radius %s: no site point', (_case, radius, kept) => {
      expect(positionVerdict(north(0.01), SITE, radius, RECEIVED, TODAY)).toEqual({ verdict: 'unknown', reason: 'noSitePoint', distanceM: null, distanceCapped: false, accuracyM: 20, radiusM: kept });
    });

    it('takes the radius’s bounds themselves', () => {
      expect(positionVerdict(north(0), SITE, 50, RECEIVED, TODAY).verdict).toBe('inside');
      expect(positionVerdict(north(0), SITE, 5000, RECEIVED, TODAY).verdict).toBe('inside');
    });

    it.each([
      ['a latitude not a number', { latitude: Number.NaN, longitude: 10.18 }],
      ['an infinite longitude', { latitude: 36.8, longitude: Infinity }],
      ['a latitude out of bounds', { latitude: 91, longitude: 10.18 }],
    ])('a site point with %s: no site point', (_case, point) => {
      expect(positionVerdict(north(0), point, 300, RECEIVED, TODAY)).toMatchObject({ verdict: 'unknown', reason: 'noSitePoint', distanceM: null });
    });

    it('a reception time that cannot be read: stale, nothing worked out', () => {
      expect(positionVerdict(north(0), SITE, 300, new Date('pas une date'), TODAY)).toMatchObject({ verdict: 'unknown', reason: 'stale', distanceM: null });
    });
  });

  it('holds its bounds in one place', () => {
    expect(POSITION_LIMITS).toEqual({
      coordinateDecimals: 4,
      accuracyMaxM: 500,
      aheadMaxMs: 30_000,
      behindMaxMs: 120_000,
      radiusDefaultM: 300,
      radiusMinM: 50,
      radiusMaxM: 5000,
      distanceStepM: 50,
      distanceCapFactor: 10,
    });
  });
});
