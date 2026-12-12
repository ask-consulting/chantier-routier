import { describe, expect, it } from 'vitest';
import { AbsenceKind, AbsencePart, PayBasis, PayMode, SalaryChangeRule } from '@chantia/shared';
import { paidByMonthBetween, payrollLines, regularizationsDue, salariesOf } from './payroll-month';
import type { FrozenMonth, MonthlyPayroll, MonthlyWorker, PayrollDayRow } from './payroll.port';

// November 2026 starts on a Sunday: 25 working days (Monday to Saturday).
const SALARY = 2_600_000;
const NOVEMBER = { month: '2026-11', rule: SalaryChangeRule.PRORATA };

const hedi = (over: Partial<MonthlyWorker> = {}): MonthlyWorker => ({
  workerId: 'w-hedi',
  workerName: 'Hedi',
  history: [{ rate: SALARY, effectiveFrom: '2026-01-01' }],
  endsOn: null,
  days: [],
  pendingAbsences: [],
  ...over,
});
const paid = (workers: MonthlyWorker[], removedByPresence: MonthlyPayroll['removedByPresence'] = []) => ({ ...NOVEMBER, payroll: { workers, removedByPresence } });
const aDay = (date: string, over: Partial<PayrollDayRow> = {}): PayrollDayRow => ({
  workerId: 'w-hedi',
  workerName: 'Hedi',
  payBasis: PayBasis.MONTH,
  worksiteId: 's',
  worksiteName: 'RN7',
  taskId: null,
  taskLabel: null,
  taskCompleted: false,
  date,
  present: true,
  hours: 8,
  payMode: PayMode.MONTH,
  rate: SALARY,
  validated: true,
  ...over,
});
const lineOf = (lines: ReturnType<typeof payrollLines>) => lines.find((line) => line.workerId === 'w-hedi');

describe('a worker paid by the month (docs/21, step C1)', () => {
  it('is paid the whole salary with no day on the roll call — never 26ths of the days pointed', () => {
    expect(lineOf(payrollLines([], [], [], [], [], paid([hedi()])))).toMatchObject({ gross: SALARY, net: SALARY, payBasis: PayBasis.MONTH, presentDays: 0 });
    // Three days pointed change nothing: the salary, not three 26ths of it.
    const days = ['2026-11-02', '2026-11-03', '2026-11-04'].map((date) => aDay(date));
    expect(lineOf(payrollLines(days, [], [], [], [], paid([hedi()])))).toMatchObject({ gross: SALARY, presentDays: 3 });
  });

  it('is due from the day they start only — taken on, or paid by the month, within it', () => {
    // From Monday the 16th: 13 working days of 26.
    const taken = hedi({ history: [{ rate: SALARY, effectiveFrom: '2026-11-16' }] });
    expect(lineOf(payrollLines([], [], [], [], [], paid([taken])))?.gross).toBe(1_300_000);

    // Paid by the day until then: those days at their frozen rate, the month from the 16th.
    const byTheDay = [aDay('2026-11-02', { payMode: PayMode.DAY, rate: 100_000 }), aDay('2026-11-03', { payMode: PayMode.DAY, rate: 100_000 })];
    expect(lineOf(payrollLines(byTheDay, [], [], [], [], paid([taken])))?.gross).toBe(1_300_000 + 200_000);
  });

  it('is due until the last day paid — deleted within the month', () => {
    // To Saturday the 14th: 12 working days of 26.
    expect(lineOf(payrollLines([], [], [], [], [], paid([hedi({ endsOn: '2026-11-14' })])))?.gross).toBe(1_200_000);
    // Gone before the month: no line.
    expect(lineOf(payrollLines([], [], [], [], [], paid([hedi({ endsOn: '2026-10-31' })])))).toBeUndefined();
  });

  it('withholds a whole day unpaid; says the absences with no reason, and withholds nothing for them', () => {
    const worker = hedi({
      days: [
        { date: '2026-11-03', present: false, absence: { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL } },
        { date: '2026-11-04', present: false, absence: null },
        { date: '2026-11-05', present: false, absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL } },
      ],
    });
    expect(lineOf(payrollLines([], [], [], [], [], paid([worker])))).toMatchObject({ gross: SALARY - 100_000, untypedAbsences: 1 });
  });

  it('counts the dates a « Present » took a whole day of absence off, once each — for any worker', () => {
    const removed = [
      { workerId: 'w-hedi', date: '2026-11-03' },
      { workerId: 'w-hedi', date: '2026-11-03' },
      { workerId: 'w-hedi', date: '2026-11-09' },
      { workerId: 'w-zied', date: '2026-11-10' },
    ];
    const zied = aDay('2026-11-10', { workerId: 'w-zied', workerName: 'Zied', payBasis: PayBasis.DAY, payMode: PayMode.DAY, rate: 100_000 });
    const lines = payrollLines([zied], [], [], [], [], paid([hedi()], removed));
    expect(lineOf(lines)?.absencesRemovedByPresence).toBe(2);
    expect(lines.find((line) => line.workerId === 'w-zied')).toMatchObject({ absencesRemovedByPresence: 1, payBasis: PayBasis.DAY, untypedAbsences: 0, gross: 100_000 });
  });
});

describe('a closed month paid by the month, worked out again (D2)', () => {
  // A raise on Monday the 16th: the rule decides the month.
  const raised = hedi({ history: [{ rate: SALARY, effectiveFrom: '2026-01-01' }, { rate: 3_900_000, effectiveFrom: '2026-11-16' }] });
  const frozenWith = (rule: SalaryChangeRule, gross: number): FrozenMonth => ({
    month: '2026-11',
    closedAt: new Date('2026-12-02T08:00:00Z'),
    closedById: 'u-1',
    salaryChangeRule: rule,
    lines: [
      { workerId: 'w-hedi', workerName: 'Hedi', presentDays: 0, hours: 0, extraHours: 0, gross, lumpSums: 0, reimbursements: 0, advances: 0, carriedOwed: 0, regularization: 0, net: gross, owedNext: 0, unvalidatedDays: 0, unratedDays: 0, pendingLumpSumTasks: 0 },
    ],
    lumpSums: [],
    regularizations: [],
  });

  it('with the rule frozen with it: no gap, whatever the company’s rule now', () => {
    const whole = payrollLines([], [], [], [], [], { month: '2026-11', rule: SalaryChangeRule.WHOLE_MONTH, payroll: { workers: [raised], removedByPresence: [] } });
    expect(lineOf(whole)?.gross).toBe(3_900_000);
    expect(regularizationsDue([frozenWith(SalaryChangeRule.WHOLE_MONTH, 3_900_000)], [], [], { workers: [raised], removedByPresence: [] })).toEqual([]);

    // Frozen under `prorata`, it reads under `prorata`: 12 working days at the old salary, 14 at the new.
    const prorata = lineOf(payrollLines([], [], [], [], [], { month: '2026-11', rule: SalaryChangeRule.PRORATA, payroll: { workers: [raised], removedByPresence: [] } }))!.gross;
    expect(prorata).toBe((12 * SALARY + 14 * 3_900_000) / 26);
    expect(regularizationsDue([frozenWith(SalaryChangeRule.PRORATA, prorata)], [], [], { workers: [raised], removedByPresence: [] })).toEqual([]);
  });

  it('pays what a day withheld since takes off — as a regularization', () => {
    const later = { ...raised, days: [{ date: '2026-11-03', present: false, absence: { kind: AbsenceKind.UNJUSTIFIED, part: AbsencePart.FULL } }] };
    expect(regularizationsDue([frozenWith(SalaryChangeRule.WHOLE_MONTH, 3_900_000)], [], [], { workers: [later], removedByPresence: [] })).toEqual([
      { workerId: 'w-hedi', workerName: 'Hedi', sourceMonth: '2026-11', amount: -100_000 },
    ]);
  });
});

describe('an absence not validated yet', () => {
  it('counts among the days not validated, once a date, only on a day the salary pays', () => {
    const taken = hedi({ history: [{ rate: SALARY, effectiveFrom: '2026-11-09' }], pendingAbsences: ['2026-11-03', '2026-11-10', '2026-11-10', '2026-11-11'] });
    const days = [aDay('2026-11-11', { validated: false }), aDay('2026-11-12', { validated: false }), aDay('2026-11-13')];
    expect(lineOf(payrollLines(days, [], [], [], [], paid([taken])))?.unvalidatedDays).toBe(3);
  });
});

describe('a file that changed its way of paying', () => {
  const line = (payMode: PayMode, rate: number, effectiveFrom: string) => ({ payMode, rate, effectiveFrom });
  const january = line(PayMode.MONTH, SALARY, '2026-01-01');
  const history = salariesOf([january, line(PayMode.DAY, 90_000, '2026-11-09'), line(PayMode.MONTH, SALARY, '2026-11-16')]);
  const rules = [SalaryChangeRule.PRORATA, SalaryChangeRule.WHOLE_MONTH];
  const grossWith = (rule: SalaryChangeRule, salaries: MonthlyWorker['history'], days: PayrollDayRow[] = []) =>
    lineOf(payrollLines(days, [], [], [], [], { ...paid([hedi({ history: salaries })]), rule }))?.gross;

  it('keeps every stretch by the month when it comes back, 0 in between', () => {
    expect(history).toEqual([
      { rate: SALARY, effectiveFrom: '2026-01-01' },
      { rate: 0, effectiveFrom: '2026-11-09' },
      { rate: SALARY, effectiveFrom: '2026-11-16' },
    ]);
  });

  it('pays the salary whole when a change was a mistake put right the same day — with either rule', () => {
    const putRight = salariesOf([january, line(PayMode.DAY, 90_000, '2026-11-10'), line(PayMode.MONTH, SALARY, '2026-11-10')]);
    // Pointed by the day in the meantime: the salary already pays that day.
    const meanwhile = [aDay('2026-11-10', { payMode: PayMode.DAY, rate: 90_000 })];
    for (const rule of rules) {
      expect(grossWith(rule, putRight)).toBe(SALARY);
      expect(grossWith(rule, putRight, meanwhile)).toBe(SALARY);
    }
  });

  it('by the month, the day, then the month again in one month: each day once, the way in force that day — with either rule', () => {
    // 25 working days less the 6 by the day: 19 of 26 at 100 DT, and two days pointed by the day.
    const days = [aDay('2026-11-03'), aDay('2026-11-10', { payMode: PayMode.DAY, rate: 90_000 }), aDay('2026-11-11', { payMode: PayMode.DAY, rate: 90_000 }), aDay('2026-11-17')];
    for (const rule of rules) {
      expect(grossWith(rule, history, days)).toBe(1_900_000 + 180_000);
    }
  });

  it('says whether the file pays by the month in a period: any stretch of it, none once deleted', () => {
    const pays = (first: string, last: string, endsOn: string | null = null) => paidByMonthBetween({ history, endsOn }, first, last);
    expect([pays('2026-11-01', '2026-11-30'), pays('2026-10-01', '2026-10-31'), pays('2025-12-01', '2025-12-31')]).toEqual([true, true, false]);
    expect([pays('2026-11-09', '2026-11-15'), pays('2026-11-09', '2026-11-16')]).toEqual([false, true]);
    expect([pays('2026-11-09', '2026-11-30', '2026-11-12'), pays('2026-11-01', '2026-11-30', '2026-11-02')]).toEqual([false, true]);
    expect(paidByMonthBetween({ history: salariesOf([line(PayMode.HOUR, 9_000, '2026-01-01')]), endsOn: null }, '2026-01-01', '2026-12-31')).toBe(false);
  });
});
