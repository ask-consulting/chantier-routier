import { describe, expect, it } from 'vitest';
import { AbsenceKind, AbsencePart, PayMode, SalaryChangeRule } from '../enums/plan.enums';
import { monthlyPay, monthSalary, referenceHourlyRate, salaryOn, withheldOn, type MonthlyDay } from './monthly';
import { regularization } from './payroll';

const SALARY = [{ rate: 1_300_000, effectiveFrom: '2026-01-01' }];
const absent = (date: string, kind: AbsenceKind | null, part = AbsencePart.FULL): MonthlyDay => ({
  date,
  present: false,
  absence: kind === null ? null : { kind, part },
});
const here = (date: string): MonthlyDay => ({ date, present: true, absence: null });

describe('monthlyPay', () => {
  it('pays the salary whole with nothing withheld — a date with no line, a paid leave, an absence with no reason', () => {
    const pay = monthlyPay('2027-03', SALARY, SalaryChangeRule.PRORATA, [here('2027-03-01'), absent('2027-03-02', AbsenceKind.PAID_LEAVE), absent('2027-03-03', null)]);
    expect(pay).toEqual({ salary: 1_300_000, withheldDays: 0, deduction: 0, base: 1_300_000, untypedAbsences: 1 });
  });

  it('withholds a whole day unpaid or unjustified at the salary over 26, and half for a half day', () => {
    const pay = monthlyPay('2027-03', SALARY, SalaryChangeRule.PRORATA, [
      absent('2027-03-02', AbsenceKind.UNPAID_LEAVE),
      absent('2027-03-03', AbsenceKind.UNJUSTIFIED, AbsencePart.HALF),
    ]);
    // 1.5 × 1 300 000 / 26 = 75 000.
    expect(pay).toMatchObject({ withheldDays: 1.5, deduction: 75_000, base: 1_225_000, untypedAbsences: 0 });
  });

  it('withholds nothing for a whole day absent here and present on another worksite, and counts a date once', () => {
    expect(withheldOn([absent('2027-03-02', AbsenceKind.UNJUSTIFIED), here('2027-03-02')])).toBe(0);
    expect(withheldOn([absent('2027-03-02', AbsenceKind.UNJUSTIFIED, AbsencePart.HALF), here('2027-03-02')])).toBe(0.5);
    expect(withheldOn([absent('2027-03-02', AbsenceKind.UNJUSTIFIED), absent('2027-03-02', AbsenceKind.UNPAID_LEAVE)])).toBe(1);
  });

  it('withholds at most 26 days, and never pays below zero', () => {
    const days = Array.from({ length: 31 }, (_, at) => absent(`2027-03-${String(at + 1).padStart(2, '0')}`, AbsenceKind.UNJUSTIFIED));
    expect(monthlyPay('2027-03', SALARY, SalaryChangeRule.PRORATA, days)).toMatchObject({ withheldDays: 26, deduction: 1_300_000, base: 0 });
  });

  it('never pays below zero when the days withheld cost more than the month\'s salary — lowered at its end, whole month', () => {
    const lowered = [...SALARY, { rate: 260_000, effectiveFrom: '2027-03-31' }];
    const days = ['02', '03', '04', '05', '06', '08'].map((day) => absent(`2027-03-${day}`, AbsenceKind.UNJUSTIFIED));
    // 6 × 1 300 000 / 26 = 300 000 withheld from a salary of 260 000.
    expect(monthlyPay('2027-03', lowered, SalaryChangeRule.WHOLE_MONTH, days)).toMatchObject({ salary: 260_000, deduction: 300_000, base: 0 });
  });

  it('withholds a day at the salary in force that day, and reads only the month asked', () => {
    const raised = [...SALARY, { rate: 2_600_000, effectiveFrom: '2027-03-15' }];
    const pay = monthlyPay('2027-03', raised, SalaryChangeRule.WHOLE_MONTH, [
      absent('2027-03-02', AbsenceKind.UNJUSTIFIED),
      absent('2027-03-16', AbsenceKind.UNJUSTIFIED),
      absent('2027-04-01', AbsenceKind.UNJUSTIFIED),
    ]);
    expect(pay).toMatchObject({ salary: 2_600_000, withheldDays: 2, deduction: 50_000 + 100_000 });
  });
});

describe('monthSalary', () => {
  // March 2027: Monday the 1st; Sundays the 7th, 14th, 21st, 28th — 27 working days.
  const raised = [...SALARY, { rate: 2_600_000, effectiveFrom: '2027-03-15' }];

  it('pays each salary for its share of the 26 days with prorata: old × j / 26 + new × (26 − j) / 26', () => {
    // 12 working days before the 15th.
    expect(monthSalary('2027-03', raised, SalaryChangeRule.PRORATA)).toBe(Math.round((1_300_000 * 12 + 2_600_000 * 14) / 26));
  });

  it('pays the new salary the whole month with wholeMonth', () => {
    expect(monthSalary('2027-03', raised, SalaryChangeRule.WHOLE_MONTH)).toBe(2_600_000);
  });

  it('counts j at most 26, and fills a short month with the last salary', () => {
    // The 31st is the 27th working day: a change on it comes too late for March.
    expect(monthSalary('2027-03', [...SALARY, { rate: 2_600_000, effectiveFrom: '2027-03-31' }], SalaryChangeRule.PRORATA)).toBe(1_300_000);
    // February 2027: 24 working days; a change on the 15th leaves 12 before it.
    expect(monthSalary('2027-02', raised.map((line, at) => (at === 1 ? { ...line, effectiveFrom: '2027-02-15' } : line)), SalaryChangeRule.PRORATA)).toBe(
      Math.round((1_300_000 * 12 + 2_600_000 * 14) / 26),
    );
  });

  it('pays nothing for the days before the first salary: a worker taken on in the month', () => {
    expect(salaryOn([{ rate: 2_600_000, effectiveFrom: '2027-03-15' }], '2027-03-14')).toBe(0);
    // From the 15th: 15 working days covered (the 21st and the 28th are Sundays).
    expect(monthSalary('2027-03', [{ rate: 2_600_000, effectiveFrom: '2027-03-15' }], SalaryChangeRule.PRORATA)).toBe(1_500_000);
  });
});

describe('the month a worker is taken on or leaves: the working days the contract covers, over 26 (tech lead, 2026-12-11)', () => {
  it('pays a worker taken on Monday the 29th of March 3 / 26, whatever the rule', () => {
    const hired = [{ rate: 2_600_000, effectiveFrom: '2027-03-29' }];
    for (const rule of [SalaryChangeRule.WHOLE_MONTH, SalaryChangeRule.PRORATA]) {
      expect(monthSalary('2027-03', hired, rule)).toBe(300_000);
    }
    // The month after: the whole salary again.
    expect(monthSalary('2027-04', hired, SalaryChangeRule.WHOLE_MONTH)).toBe(2_600_000);
  });

  it('pays a worker taken on Monday the 15th of February 12 / 26', () => {
    const hired = [{ rate: 2_600_000, effectiveFrom: '2027-02-15' }];
    for (const rule of [SalaryChangeRule.WHOLE_MONTH, SalaryChangeRule.PRORATA]) {
      expect(monthSalary('2027-02', hired, rule)).toBe(1_200_000);
    }
  });

  it('keeps a whole month at 26 / 26 — taken on the 2nd of a month of 27 working days included', () => {
    expect(monthSalary('2027-03', SALARY, SalaryChangeRule.PRORATA)).toBe(1_300_000);
    // March 2027 from Tuesday the 2nd: 26 working days.
    expect(monthSalary('2027-03', [{ rate: 2_600_000, effectiveFrom: '2027-03-02' }], SalaryChangeRule.WHOLE_MONTH)).toBe(2_600_000);
  });

  it('pays a worker leaving on Friday the 5th the 5 working days to it, and withholds nothing after', () => {
    for (const rule of [SalaryChangeRule.WHOLE_MONTH, SalaryChangeRule.PRORATA]) {
      expect(monthSalary('2027-03', SALARY, rule, '2027-03-05')).toBe(250_000);
      const pay = monthlyPay('2027-03', SALARY, rule, [absent('2027-03-04', AbsenceKind.UNJUSTIFIED), absent('2027-03-08', AbsenceKind.UNJUSTIFIED)], '2027-03-05');
      // The 4th withholds a day; the 8th, after leaving, nothing.
      expect(pay).toMatchObject({ salary: 250_000, withheldDays: 1, deduction: 50_000, base: 200_000 });
    }
    // Leaving on the last day: the whole month.
    expect(monthSalary('2027-03', SALARY, SalaryChangeRule.WHOLE_MONTH, '2027-03-31')).toBe(1_300_000);
  });
});

describe('a month that begins or ends on a Sunday (provisional, for the chartered accountant)', () => {
  const rules = [SalaryChangeRule.PRORATA, SalaryChangeRule.WHOLE_MONTH];

  it('is whole for a worker taken on the Monday after the 1st: every working day covered', () => {
    // November 2026: Sunday the 1st, 25 working days.
    for (const rule of rules) {
      expect(monthSalary('2026-11', [{ rate: 1_300_000, effectiveFrom: '2026-11-02' }], rule)).toBe(1_300_000);
      expect(monthSalary('2026-11', [{ rate: 1_300_000, effectiveFrom: '2026-11-03' }], rule)).toBe(24 * 50_000);
    }
  });

  it('is whole for a worker leaving on the Saturday before a Sunday the 31st — at their last salary', () => {
    // January 2027: 31 days, Sunday the 31st, 26 working days.
    const raised = [...SALARY, { rate: 2_600_000, effectiveFrom: '2027-01-18' }];
    for (const rule of rules) {
      expect(monthSalary('2027-01', [{ rate: 1_300_000, effectiveFrom: '2026-01-01' }], rule, '2027-01-30')).toBe(1_300_000);
      expect(monthSalary('2027-01', [{ rate: 1_300_000, effectiveFrom: '2026-01-01' }], rule, '2027-01-29')).toBe(25 * 50_000);
    }
    const from2026 = raised.map((line, at) => (at === 0 ? { ...line, effectiveFrom: '2026-01-01' } : line));
    expect(monthSalary('2027-01', from2026, SalaryChangeRule.WHOLE_MONTH, '2027-01-30')).toBe(2_600_000);
    // 14 working days at the first salary, 12 at the second.
    expect(monthSalary('2027-01', from2026, SalaryChangeRule.PRORATA, '2027-01-30')).toBe(14 * 50_000 + 12 * 100_000);
  });

  it('pays 26 / 26 for the 27 working days of a month, never 27', () => {
    for (const rule of rules) {
      expect(monthSalary('2027-03', [{ rate: 1_300_000, effectiveFrom: '2027-03-01' }], rule)).toBe(1_300_000);
      expect(monthSalary('2027-03', [{ rate: 1_300_000, effectiveFrom: '2027-03-01' }], rule, '2027-03-30')).toBe(1_300_000);
      expect(monthSalary('2027-03', [{ rate: 1_300_000, effectiveFrom: '2027-03-01' }], rule, '2027-03-29')).toBe(25 * 50_000);
    }
  });
});

describe('a month the file pays another way for some days', () => {
  // March 2027: 27 working days, Sundays the 7th, 14th, 21st and 28th.
  const month = (effectiveFrom: string, rate = 1_300_000) => ({ rate, effectiveFrom });
  const otherWay = (effectiveFrom: string) => ({ rate: 0, effectiveFrom });
  const rules = [SalaryChangeRule.PRORATA, SalaryChangeRule.WHOLE_MONTH];

  it('pays the days the salary covers, before and after — the same with either rule', () => {
    for (const rule of rules) {
      // By the day from Monday the 8th to Saturday the 13th: 27 − 6 = 21 working days of 26.
      expect(monthSalary('2027-03', [...SALARY, otherWay('2027-03-08'), month('2027-03-15')], rule)).toBe(1_050_000);
      // Back at another salary: 6 days at the first, 15 at the second.
      expect(monthSalary('2027-03', [...SALARY, otherWay('2027-03-08'), month('2027-03-15', 2_600_000)], rule)).toBe(6 * 50_000 + 15 * 100_000);
      // For good: the 6 working days before it, never nothing.
      expect(monthSalary('2027-03', [...SALARY, otherWay('2027-03-08')], rule)).toBe(300_000);
      expect(monthSalary('2027-04', [...SALARY, otherWay('2027-03-08')], rule)).toBe(0);
    }
  });

  it('pays the month whole when the change was taken back the same day, or held a Sunday only', () => {
    for (const rule of rules) {
      expect(monthSalary('2027-03', [...SALARY, otherWay('2027-03-10'), month('2027-03-10')], rule)).toBe(1_300_000);
      expect(monthSalary('2027-03', [...SALARY, otherWay('2027-03-14'), month('2027-03-15')], rule)).toBe(1_300_000);
    }
  });

  it('withholds nothing on a day paid another way', () => {
    const days = [absent('2027-03-10', AbsenceKind.UNJUSTIFIED), absent('2027-03-16', AbsenceKind.UNJUSTIFIED)];
    expect(monthlyPay('2027-03', [...SALARY, otherWay('2027-03-08'), month('2027-03-15')], SalaryChangeRule.PRORATA, days)).toMatchObject({ withheldDays: 1, deduction: 50_000, base: 1_000_000 });
  });
});

describe('a day withheld is a working day (provisional, for the chartered accountant)', () => {
  it('withholds nothing for an unpaid leave set on a Sunday', () => {
    // The 7th of March 2027 is a Sunday; the 8th a Monday.
    const pay = monthlyPay('2027-03', SALARY, SalaryChangeRule.PRORATA, [absent('2027-03-07', AbsenceKind.UNPAID_LEAVE), absent('2027-03-08', AbsenceKind.UNPAID_LEAVE)]);
    expect(pay).toMatchObject({ withheldDays: 1, deduction: 50_000 });
  });
});

describe('referenceHourlyRate', () => {
  it('is the rate by the hour, the day over 8, the salary over 26 × 8, and none by the task', () => {
    expect(referenceHourlyRate(PayMode.HOUR, 6_500)).toBe(6_500);
    expect(referenceHourlyRate(PayMode.DAY, 52_000)).toBe(6_500);
    expect(referenceHourlyRate(PayMode.MONTH, 1_352_000)).toBe(6_500);
    expect(referenceHourlyRate(PayMode.TASK, 900_000)).toBeNull();
  });
});

describe('the regularization of a validated month (docs/21)', () => {
  it('is the new calculation less the one frozen at the closing — never less the amount retained', () => {
    // Worked out 1 000 dinars, retained 900, a day corrected since: 1 100.
    const frozen = 1_000_000;
    const retained = 900_000;
    const plus = regularization(frozen, 1_100_000);
    expect(plus).toBe(100_000);
    // The accountant's correction stays: 900 + 100 = 1 000 paid in all.
    expect(retained + plus).toBe(1_000_000);
  });
});
