import { describe, expect, it } from 'vitest';
import { PayMode } from '../enums/plan.enums';
import { lumpSumShares, monthDays, netPay, regularization, type PayrollDay } from './payroll';

const day = (over: Partial<PayrollDay>): PayrollDay => ({
  date: '2026-12-01',
  worksiteId: 'w-1',
  taskId: 't-1',
  present: true,
  hours: 8,
  payMode: PayMode.DAY,
  rate: 40_000,
  validated: true,
  ...over,
});

describe('monthDays', () => {
  it('pays validated days only, at their frozen rates, and counts the others apart', () => {
    const month = monthDays([
      day({ date: '2026-12-01' }),
      day({ date: '2026-12-02', payMode: PayMode.HOUR, rate: 5_500, hours: 6 }),
      day({ date: '2026-12-03', validated: false }),
      day({ date: '2026-12-04', present: false, hours: 0, payMode: null, rate: null }),
    ]);
    expect(month).toEqual({ presentDays: 2, hours: 14, extraHours: 0, gross: 40_000 + 33_000, daysByTask: 0, unvalidatedDays: 1, unratedDays: 0 });
  });

  it('makes one day present of two tasks on the same date, and takes the normal day off their hours together', () => {
    const month = monthDays([day({ taskId: 't-1', hours: 6 }), day({ taskId: 't-2', worksiteId: 'w-2', hours: 4 }), day({ date: '2026-12-02', hours: 9 })], 8);
    expect(month.presentDays).toBe(2);
    expect(month.hours).toBe(19);
    expect(month.extraHours).toBe(2 + 1);
  });

  it('counts every kind of day as dates: one date on two tasks is one day, whatever is counted', () => {
    const month = monthDays([
      day({ taskId: 't-1', payMode: PayMode.TASK, rate: null }),
      day({ taskId: 't-2', payMode: PayMode.TASK, rate: null }),
      day({ date: '2026-12-02', taskId: 't-1', validated: false }),
      day({ date: '2026-12-02', taskId: 't-2', validated: false }),
      day({ date: '2026-12-03', taskId: 't-1', rate: null }),
      day({ date: '2026-12-03', taskId: 't-2', rate: null }),
    ]);
    expect([month.presentDays, month.daysByTask, month.unvalidatedDays, month.unratedDays]).toEqual([2, 1, 1, 1]);
  });

  it('counts a day by the task, paid with its task; and a day with no rate, short', () => {
    const month = monthDays([day({ payMode: PayMode.TASK, rate: null }), day({ date: '2026-12-02', rate: null })]);
    expect(month.gross).toBe(0);
    expect(month.daysByTask).toBe(1);
    expect(month.unratedDays).toBe(1);
  });
});

describe('lumpSumShares', () => {
  it('splits by the days pointed, and the shares add up to the lump sum exactly', () => {
    const shares = lumpSumShares(1_000_000, [
      { workerId: 'a', days: 1 },
      { workerId: 'b', days: 1 },
      { workerId: 'c', days: 1 },
    ]);
    expect(shares.map((share) => share.amount)).toEqual([333_334, 333_333, 333_333]);
    expect(shares.reduce((sum, share) => sum + share.amount, 0)).toBe(1_000_000);
  });

  it('gives the millimes left to the largest remainders, the order given breaking a tie', () => {
    // 100 × 2/7 = 28.57, × 3/7 = 42.86, × 2/7 = 28.57: floors 28 + 42 + 28 = 98, two left.
    const shares = lumpSumShares(100, [
      { workerId: 'a', days: 2 },
      { workerId: 'b', days: 3 },
      { workerId: 'c', days: 2 },
    ]);
    expect(shares).toEqual([
      { workerId: 'a', amount: 29 },
      { workerId: 'b', amount: 43 },
      { workerId: 'c', amount: 28 },
    ]);
  });

  it('holds for many workers and odd amounts — never a millime more or less', () => {
    for (const amount of [1, 7, 999_999, 1_234_567]) {
      const claims = Array.from({ length: 13 }, (_, at) => ({ workerId: `w${at}`, days: (at % 5) + 1 }));
      expect(lumpSumShares(amount, claims).reduce((sum, share) => sum + share.amount, 0)).toBe(amount);
    }
  });

  it('counts in whole numbers: 1 000 over three single days, and a large amount, give exact shares to the right workers', () => {
    expect(lumpSumShares(1_000, [{ workerId: 'a', days: 1 }, { workerId: 'b', days: 1 }, { workerId: 'c', days: 1 }])).toEqual([
      { workerId: 'a', amount: 334 },
      { workerId: 'b', amount: 333 },
      { workerId: 'c', amount: 333 },
    ]);
    const large = lumpSumShares(987_654_321_001, [{ workerId: 'a', days: 7 }, { workerId: 'b', days: 11 }, { workerId: 'c', days: 13 }]);
    expect(large.reduce((sum, share) => sum + share.amount, 0)).toBe(987_654_321_001);
    for (const share of large) {
      expect(Number.isInteger(share.amount)).toBe(true);
    }
  });

  it('pays nobody with no day pointed, and leaves out a worker with none', () => {
    expect(lumpSumShares(500, [{ workerId: 'a', days: 0 }])).toEqual([]);
    expect(lumpSumShares(500, [{ workerId: 'a', days: 0 }, { workerId: 'b', days: 2 }])).toEqual([{ workerId: 'b', amount: 500 }]);
  });
});

describe('netPay', () => {
  const nothing = { gross: 0, lumpSums: 0, reimbursements: 0, advances: 0, carriedOwed: 0, regularization: 0 };

  it('adds the lump sums and what is paid back, takes off the advances and what was owed', () => {
    expect(netPay({ ...nothing, gross: 900_000, lumpSums: 100_000, reimbursements: 20_000, advances: 200_000, carriedOwed: 50_000 })).toEqual({ net: 770_000, owedNext: 0 });
  });

  it('never pays a negative month: an advance larger than the month leaves the rest owed, carried', () => {
    expect(netPay({ ...nothing, gross: 100_000, advances: 300_000 })).toEqual({ net: 0, owedNext: 200_000 });
  });

  it('takes a regularization either way', () => {
    expect(netPay({ ...nothing, gross: 100_000, regularization: -30_000 })).toEqual({ net: 70_000, owedNext: 0 });
    expect(netPay({ ...nothing, gross: 100_000, regularization: 15_000 })).toEqual({ net: 115_000, owedNext: 0 });
  });
});

describe('regularization', () => {
  it('is the difference with the closed month: owed when more, taken back when less', () => {
    expect(regularization(800_000, 840_000)).toBe(40_000);
    expect(regularization(800_000, 760_000)).toBe(-40_000);
    expect(regularization(800_000, 800_000)).toBe(0);
  });
});
