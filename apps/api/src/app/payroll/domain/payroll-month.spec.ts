import { describe, expect, it } from 'vitest';
import { PayMode, SalaryChangeRule } from '@chantia/shared';
import { monthBase, regularizationsDue } from './payroll-month';
import type { AdvanceGiven, FrozenMonth, PayrollDayRow } from './payroll.port';

const day = (date: string, over: Partial<PayrollDayRow> = {}): PayrollDayRow => ({
  workerId: 'w',
  workerName: 'Zied',
  payBasis: null,
  worksiteId: 's',
  worksiteName: 'RN7',
  taskId: null,
  taskLabel: null,
  taskCompleted: false,
  date,
  present: true,
  hours: 8,
  payMode: PayMode.DAY,
  rate: 40_000,
  validated: true,
  ...over,
});
const advance = (date: string, amount: number): AdvanceGiven => ({ expenseId: date, workerId: 'w', workerName: 'Zied', date, amount, givenByLabel: null, worksiteName: 'RN7' });
const line = (over: Partial<FrozenMonth['lines'][number]> = {}): FrozenMonth['lines'][number] => ({
  workerId: 'w',
  workerName: 'Zied',
  presentDays: 1,
  hours: 8,
  extraHours: 0,
  gross: 40_000,
  lumpSums: 0,
  reimbursements: 0,
  advances: 0,
  carriedOwed: 0,
  regularization: 0,
  net: 40_000,
  owedNext: 0,
  unvalidatedDays: 0,
  unratedDays: 0,
  pendingLumpSumTasks: 0,
  ...over,
});
const closed = (month: string, lines: FrozenMonth['lines'], regularizations: FrozenMonth['regularizations'] = []): FrozenMonth => ({
  month,
  closedAt: new Date(),
  closedById: 'x',
  salaryChangeRule: SalaryChangeRule.PRORATA,
  lines,
  lumpSums: [],
  regularizations,
});

describe('what corrects the closed months (docs/21, D2)', () => {
  it('takes a month’s own base: never what it carried, nor what it corrected', () => {
    expect(monthBase(line({ gross: 50, lumpSums: 30, reimbursements: 5, advances: 20, carriedOwed: 1_000, regularization: 7 }))).toBe(65);
  });

  it('owes nothing when a closed month still comes to what it froze — its lump sums and carry left as frozen', () => {
    const october = closed('2026-10', [line({ lumpSums: 300_000, carriedOwed: 9_000, advances: 10_000, net: 321_000 })]);
    expect(regularizationsDue([october], [day('2026-10-05')], [advance('2026-10-09', 10_000)])).toEqual([]);
  });

  it('pays the difference by month, less what later months settled of it, a worker with no frozen line included', () => {
    const october = closed('2026-10', [line()]);
    const november = closed('2026-11', [line({ gross: 0, regularization: 20_000 })], [{ workerId: 'w', workerName: 'Zied', sourceMonth: '2026-10', amount: 20_000 }]);
    const days = [day('2026-10-05'), day('2026-10-06'), day('2026-10-07', { hours: 4 }), day('2026-11-02', { workerId: 'n', workerName: 'Nour' })];
    expect(regularizationsDue([october, november], days, [advance('2026-11-20', 5_000)])).toEqual([
      { workerId: 'w', workerName: 'Zied', sourceMonth: '2026-10', amount: 40_000 },
      { workerId: 'w', workerName: 'Zied', sourceMonth: '2026-11', amount: -5_000 },
      { workerId: 'n', workerName: 'Nour', sourceMonth: '2026-11', amount: 40_000 },
    ]);
  });
});
