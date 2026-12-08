import { describe, expect, it } from 'vitest';
import { PayMode } from '../enums/plan.enums';
import { isMonth, monthBounds, monthOf, monthPay, nextMonth, previousMonth } from './attendance-month';

describe('a month of attendance', () => {
  it('is YYYY-MM, a real month, between 2000 and 2100', () => {
    for (const month of ['2026-12', '2000-01', '2100-12']) {
      expect(isMonth(month)).toBe(true);
    }
    for (const month of ['2026-13', '2026-00', '2026-1', '1999-12', '2101-01', '2026-12-01', 202612, null, '']) {
      expect(isMonth(month)).toBe(false);
    }
  });

  it('is this month on the site’s clock: 23:30 in Tunis on the last day of the month is still that month', () => {
    expect(monthOf(new Date('2026-11-30T22:30:00Z'))).toBe('2026-11');
    expect(monthOf(new Date('2026-11-30T23:30:00Z'))).toBe('2026-12');
  });

  it('runs from its first day to its last — leap years included — and has one before it', () => {
    expect(monthBounds('2026-12')).toEqual({ first: '2026-12-01', last: '2026-12-31' });
    expect(monthBounds('2028-02')).toEqual({ first: '2028-02-01', last: '2028-02-29' });
    expect(monthBounds('2026-02')).toEqual({ first: '2026-02-01', last: '2026-02-28' });
    expect(previousMonth('2026-12')).toBe('2026-11');
    expect(previousMonth('2027-01')).toBe('2026-12');
  });

  it('comes to the days at their frozen rates, and says the days paid by the task it leaves out', () => {
    expect(
      monthPay([
        { present: true, hours: 8, payMode: PayMode.DAY, rate: 60_000 },
        { present: true, hours: 4, payMode: PayMode.DAY, rate: 60_000 },
        { present: true, hours: 3, payMode: PayMode.HOUR, rate: 7_500 },
        { present: true, hours: 8, payMode: PayMode.TASK, rate: 900_000 },
        { present: false, hours: 0, payMode: PayMode.DAY, rate: 60_000 },
        { present: true, hours: 8, payMode: null, rate: null },
      ]),
    ).toEqual({ total: 60_000 + 30_000 + 22_500, daysByTask: 1 });
  });

  it('steps a month forward, across the year too — the inverse of previousMonth', () => {
    expect(nextMonth('2026-12')).toBe('2027-01');
    expect(nextMonth('2026-01')).toBe('2026-02');
    expect(nextMonth('2026-09')).toBe('2026-10');
    for (const month of ['2026-01', '2026-06', '2026-12']) {
      expect(previousMonth(nextMonth(month))).toBe(month);
    }
  });
});
