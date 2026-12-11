import { describe, expect, it } from 'vitest';
import { PayMode } from '../enums/plan.enums';
import { dayCost, isValidEffectiveDate, rateOn } from './rates';

const line = (effectiveFrom: string, rate: number, payMode = PayMode.DAY) => ({
  effectiveFrom,
  rate,
  payMode,
});

describe('rateOn', () => {
  const history = [line('2026-12-16', 140_000), line('2026-11-01', 128_000), line('2027-01-01', 150_000)];

  it('takes the latest rate whose day has come, in whatever order the lines arrive', () => {
    expect(rateOn(history, '2026-12-15')?.rate).toBe(128_000);
    expect(rateOn(history, '2026-12-16')?.rate).toBe(140_000);
    expect(rateOn(history, '2027-03-01')?.rate).toBe(150_000);
  });

  it('takes the first known rate for a day before it', () => {
    expect(rateOn(history, '2026-10-20')?.rate).toBe(128_000);
  });

  it('has nothing to say without a history', () => {
    expect(rateOn([], '2026-12-02')).toBeNull();
  });

  it('carries the way of paying with the rate', () => {
    expect(rateOn([line('2026-11-01', 16_000, PayMode.HOUR)], '2026-12-02')?.payMode).toBe(PayMode.HOUR);
  });
});

describe('dayCost', () => {
  const day = { present: true, hours: 8, payMode: PayMode.DAY, rate: 128_000 };

  it('pays a full day its rate, a shorter one in proportion', () => {
    expect(dayCost(day)).toBe(128_000);
    expect(dayCost({ ...day, hours: 4 })).toBe(64_000);
  });

  it('costs a day of a worker paid by the month the salary over 26, whatever the hours, rounded once', () => {
    const month = { ...day, payMode: PayMode.MONTH, rate: 1_300_000 };
    expect(dayCost(month)).toBe(50_000);
    expect(dayCost({ ...month, hours: 4 })).toBe(50_000);
    expect(dayCost({ ...month, rate: 1_000_000 })).toBe(38_462);
    expect(dayCost({ ...month, present: false })).toBe(0);
  });

  it('pays by the hour the hours times the rate, rounded once', () => {
    expect(dayCost({ ...day, payMode: PayMode.HOUR, rate: 16_333, hours: 7.5 })).toBe(122_498);
  });

  it('costs nothing for an absence, a lump sum, or a day with no rate', () => {
    expect(dayCost({ ...day, present: false })).toBe(0);
    expect(dayCost({ ...day, payMode: PayMode.TASK })).toBe(0);
    expect(dayCost({ ...day, rate: null })).toBe(0);
    expect(dayCost({ ...day, payMode: null })).toBe(0);
  });
});

describe('isValidEffectiveDate', () => {
  it('accepts today and later, never a day already worked', () => {
    expect(isValidEffectiveDate('2026-12-02', '2026-12-02')).toBe(true);
    expect(isValidEffectiveDate('2027-01-01', '2026-12-02')).toBe(true);
    expect(isValidEffectiveDate('2026-12-01', '2026-12-02')).toBe(false);
  });
});
