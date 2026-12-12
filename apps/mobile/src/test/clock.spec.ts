import { siteDay } from '@/features/attendance/model/attendance';
import { holdClock } from './clock';

const NOON = 11; // UTC: Tunis is an hour ahead, all year round.
const MINUTE = 60_000;

describe('the clock of the tests (jest.setup.js)', () => {
  it('starts at noon in Tunis, on the real day, and goes on', async () => {
    const now = new Date();
    expect(now.getUTCHours()).toBe(NOON);
    expect(now).toBeInstanceOf(Date);
    expect(siteDay()).toBe(now.toISOString().slice(0, 10));
    // Never more than half a day from the phone's: the day is today's, not one written here.
    expect(Math.abs(Date.now() - jest.getRealSystemTime())).toBeLessThanOrEqual(12 * 60 * MINUTE + MINUTE);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(Date.now()).toBeGreaterThan(now.getTime());
    expect(new Date(0).toISOString()).toBe('1970-01-01T00:00:00.000Z');
  });

  it('is held where a test says, then given back', () => {
    holdClock(new Date('2026-12-08T23:30:00Z'));
    expect(new Date().toISOString()).toBe('2026-12-08T23:30:00.000Z');
    jest.useRealTimers();
    expect(new Date().getUTCHours()).toBe(NOON);
  });
});
