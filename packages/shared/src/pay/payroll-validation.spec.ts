import { describe, expect, it } from 'vitest';
import { COMPANY_PRIVILEGES } from '../access/permission-catalog';
import { AbsencePart, AbsenceKind, PayBasis } from '../enums/plan.enums';
import { Permission } from '../enums/permission.enums';
import { absenceAfter, absenceOverwriteNeedsVersion, absenceProblem, ATTENDANCE_ABSENCE_ERRORS, leaveChangeNeedsVersion } from '../interfaces/attendance.interface';
import { PAYROLL_AMOUNT_MAX, PAYROLL_ERRORS, PAYROLL_REASON_MAX } from '../interfaces/payroll.interface';
import { isPayrollAmount, parsePayrollAmount, payrollValidationProblem, retainedBase, workerPayProblem } from './payroll-validation';

describe('a line of pay validated', () => {
  it('keeps the amount worked out with no reason, a corrected one only with its reason', () => {
    expect(payrollValidationProblem({ computedAmount: 1_000_000, retainedAmount: 1_000_000 })).toBeNull();
    expect(payrollValidationProblem({ computedAmount: 1_000_000, retainedAmount: 900_000 })).toEqual({ field: 'reason', code: PAYROLL_ERRORS.reasonRequired });
    expect(payrollValidationProblem({ computedAmount: 1_000_000, retainedAmount: 900_000, reason: '   ' })).toEqual({ field: 'reason', code: PAYROLL_ERRORS.reasonRequired });
    expect(payrollValidationProblem({ computedAmount: 1_000_000, retainedAmount: 900_000, reason: 'avance versée en espèces hors système' })).toBeNull();
  });

  it('bounds the reason, counted as the API counts text', () => {
    const at = (length: number) => ({ computedAmount: 1, retainedAmount: 2, reason: 'a'.repeat(length) });
    expect(payrollValidationProblem(at(PAYROLL_REASON_MAX))).toBeNull();
    expect(payrollValidationProblem(at(PAYROLL_REASON_MAX + 1))).toEqual({ field: 'reason', code: PAYROLL_ERRORS.reasonTooLong, params: { max: 500 } });
    // A brick is one character to the API, two UTF-16 units to .length.
    const bricks = (length: number) => ({ computedAmount: 1, retainedAmount: 2, reason: '\u{1F9F1}'.repeat(length) });
    expect(payrollValidationProblem(bricks(PAYROLL_REASON_MAX))).toBeNull();
    expect(payrollValidationProblem(bricks(PAYROLL_REASON_MAX + 1))?.code).toBe(PAYROLL_ERRORS.reasonTooLong);
  });

  it('keeps whole millimes from minus the bound to the bound, nothing else — before any reason', () => {
    const kept = (retainedAmount: number) => payrollValidationProblem({ computedAmount: 5, retainedAmount, reason: 'x' });
    for (const amount of [-PAYROLL_AMOUNT_MAX, -1, 0, PAYROLL_AMOUNT_MAX]) {
      expect(kept(amount)).toBeNull();
    }
    for (const amount of [-PAYROLL_AMOUNT_MAX - 1, -1.5, 1.5, PAYROLL_AMOUNT_MAX + 1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(kept(amount)).toEqual({ field: 'retainedAmount', code: PAYROLL_ERRORS.retainedAmountInvalid, params: { max: PAYROLL_AMOUNT_MAX } });
    }
    // A rate and a worker's pay stay above 0: only a month's base goes below.
    expect(isPayrollAmount(-1)).toBe(false);
    expect(isPayrollAmount(0, { aboveZero: true })).toBe(false);
    expect(isPayrollAmount('5')).toBe(false);
  });

  it('a base below 0 — the advances past what was earned: kept as worked out with no reason, any other amount with one', () => {
    expect(payrollValidationProblem({ computedAmount: -60_000, retainedAmount: -60_000 })).toBeNull();
    for (const retainedAmount of [-70_000, 0, 60_000]) {
      expect(payrollValidationProblem({ computedAmount: -60_000, retainedAmount })).toEqual({ field: 'reason', code: PAYROLL_ERRORS.reasonRequired });
      expect(payrollValidationProblem({ computedAmount: -60_000, retainedAmount, reason: 'avance rendue en espèces' })).toBeNull();
    }
    // Below the base worked out, a positive one: still a reason.
    expect(payrollValidationProblem({ computedAmount: 40_000, retainedAmount: -60_000 })).toEqual({ field: 'reason', code: PAYROLL_ERRORS.reasonRequired });
  });

  it('reads a base typed with its sign, in millimes, as far as the API takes it', () => {
    expect(parsePayrollAmount('-60')).toBe(-60_000);
    expect(parsePayrollAmount(' \u221260,5 ')).toBe(-60_500);
    expect(parsePayrollAmount('12.345')).toBe(12_345);
    expect(parsePayrollAmount('0')).toBe(0);
    expect(Object.is(parsePayrollAmount('-0'), 0)).toBe(true);
    expect(parsePayrollAmount(String(PAYROLL_AMOUNT_MAX / 1000))).toBe(PAYROLL_AMOUNT_MAX);
    expect(parsePayrollAmount(`-${PAYROLL_AMOUNT_MAX / 1000}`)).toBe(-PAYROLL_AMOUNT_MAX);
    for (const typed of [`-${PAYROLL_AMOUNT_MAX / 1000},001`, `${PAYROLL_AMOUNT_MAX / 1000},001`, '+5', '--5', '5-', '- 5', '1 234', '1.234,5', '5,1234', '', '-']) {
      expect(parsePayrollAmount(typed)).toBeNull();
    }
  });

  it('starts the net from the amount kept once validated, from the one worked out otherwise — even after coming back to proposed', () => {
    const validation = { computedAmount: 1_000_000, retainedAmount: 900_000, reason: 'x', by: null, at: '2026-12-10T08:00:00.000Z' };
    expect(retainedBase({ status: 'validated', computedAmount: 1_000_000, validation })).toBe(900_000);
    expect(retainedBase({ status: 'proposed', computedAmount: 1_100_000, validation })).toBe(1_100_000);
    expect(retainedBase({ status: 'proposed', computedAmount: 1_000_000, validation: null })).toBe(1_000_000);
    expect(retainedBase({})).toBeNull();
  });
});

describe('the right to validate the pay', () => {
  it('is a company privilege, never given on a list of worksites', () => {
    expect(COMPANY_PRIVILEGES.has(Permission.PAYROLL_VALIDATE)).toBe(true);
  });
});

describe('an absence on the roll call', () => {
  it('is a whole day only absent; half a day may go with half a day present', () => {
    const full = { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL };
    const half = { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.HALF };
    expect(absenceProblem({ present: true, absence: full })).toBe(ATTENDANCE_ABSENCE_ERRORS.whilePresent);
    expect(absenceProblem({ present: false, absence: full })).toBeNull();
    expect(absenceProblem({ present: true, absence: half })).toBeNull();
    expect(absenceProblem({ present: true, absence: null })).toBeNull();
  });
});

describe('the pay on a worker\'s file', () => {
  const today = '2026-12-11';
  const month = { payBasis: PayBasis.MONTH };
  const pay = (over: object = {}) => ({ payBasis: PayBasis.MONTH, rate: 1_200_000, ...over });

  it('takes a pay from the start with no reason, a change only with its reason', () => {
    expect(workerPayProblem({ pay: pay() }, null, today)).toBeNull();
    expect(workerPayProblem({ pay: pay() }, month, today)).toEqual({ field: 'pay.reason', code: PAYROLL_ERRORS.reasonRequired });
    expect(workerPayProblem({ pay: pay({ reason: 'augmentation' }) }, month, today)).toBeNull();
    expect(workerPayProblem({ pay: pay({ reason: 'a'.repeat(PAYROLL_REASON_MAX + 1) }) }, null, today)?.code).toBe(PAYROLL_ERRORS.reasonTooLong);
  });

  it('bounds hourlyRate as a pay: above 0, at most PAYROLL_AMOUNT_MAX — never left to the base', () => {
    const hour = { payBasis: PayBasis.HOUR };
    for (const current of [null, hour]) {
      expect(workerPayProblem({ hourlyRate: PAYROLL_AMOUNT_MAX + 1 }, current, today)).toEqual({ field: 'hourlyRate', code: PAYROLL_ERRORS.rateInvalid, params: { max: PAYROLL_AMOUNT_MAX } });
      expect(workerPayProblem({ hourlyRate: 0 }, current, today)?.code).toBe(PAYROLL_ERRORS.rateInvalid);
      expect(workerPayProblem({ hourlyRate: PAYROLL_AMOUNT_MAX }, current, today)).toBeNull();
    }
    // `null` stays « no rate sent », refused before by the API.
    expect(workerPayProblem({ hourlyRate: null }, hour, today)).toBeNull();
  });

  it('never takes hourlyRate with pay, nor on a worker paid by the month', () => {
    expect(workerPayProblem({ pay: pay(), hourlyRate: 5000 }, null, today)).toEqual({ field: 'pay', code: PAYROLL_ERRORS.payAndHourlyRate });
    expect(workerPayProblem({ hourlyRate: 5000 }, month, today)).toEqual({ field: 'hourlyRate', code: PAYROLL_ERRORS.hourlyRateOnMonthly });
    expect(workerPayProblem({ hourlyRate: 5000 }, { payBasis: PayBasis.DAY }, today)).toEqual({ field: 'hourlyRate', code: PAYROLL_ERRORS.hourlyRateOnDaily });
    expect(workerPayProblem({ hourlyRate: 5000 }, { payBasis: PayBasis.HOUR }, today)).toBeNull();
    // null is no rate sent: never a conflict with pay.
    expect(workerPayProblem({ pay: pay(), hourlyRate: null }, null, today)).toBeNull();
    expect(workerPayProblem({ hourlyRate: 5000 }, null, today)).toBeNull();
  });

  it('takes a rate of whole millimes above 0, at most the bound', () => {
    expect(workerPayProblem({ pay: pay({ rate: PAYROLL_AMOUNT_MAX }) }, null, today)).toBeNull();
    for (const rate of [0, -1, 1.5, PAYROLL_AMOUNT_MAX + 1]) {
      expect(workerPayProblem({ pay: pay({ rate }) }, null, today)).toEqual({ field: 'pay.rate', code: PAYROLL_ERRORS.rateInvalid, params: { max: PAYROLL_AMOUNT_MAX } });
    }
  });

  it('starts a pay on the site\'s today or later, never before', () => {
    expect(workerPayProblem({ pay: pay({ effectiveFrom: today }) }, null, today)).toBeNull();
    expect(workerPayProblem({ pay: pay({ effectiveFrom: '2026-12-10' }) }, null, today)).toEqual({ field: 'pay.effectiveFrom', code: PAYROLL_ERRORS.effectiveFromPast });
  });

  it('starts another way of paying today: only the amount may be dated later', () => {
    const later = '2999-01-01';
    const month = { payBasis: PayBasis.MONTH, reason: 'x' };
    expect(workerPayProblem({ pay: pay({ ...month, effectiveFrom: later }) }, { payBasis: PayBasis.HOUR }, today)).toEqual({
      field: 'pay.effectiveFrom',
      code: PAYROLL_ERRORS.basisChangeFromToday,
    });
    expect(workerPayProblem({ pay: pay({ ...month, effectiveFrom: today }) }, { payBasis: PayBasis.HOUR }, today)).toBeNull();
    expect(workerPayProblem({ pay: pay({ ...month, effectiveFrom: later }) }, { payBasis: PayBasis.MONTH }, today)).toBeNull();
    // A file with no way of paying yet: its first one may start later.
    expect(workerPayProblem({ pay: pay({ ...month, effectiveFrom: later }) }, { payBasis: null }, today)).toBeNull();
  });
});

describe('the absence a PUT of the roll call leaves', () => {
  const full = { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL };
  const half = { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.HALF };

  it('keeps it when left out, replaces it when sent, takes it off with null', () => {
    expect(absenceAfter(full, { present: false })).toEqual({ absence: full, removed: false });
    expect(absenceAfter(full, { present: false, absence: half })).toEqual({ absence: half, removed: false });
    expect(absenceAfter(full, { present: false, absence: null })).toEqual({ absence: null, removed: false });
  });

  it('takes a whole day off under « Present » left without it — said — and keeps half a day', () => {
    expect(absenceAfter(full, { present: true })).toEqual({ absence: null, removed: true });
    // Said `null`, it is taken off all the same — never by an absent day, nor when half a day is put in its place.
    expect(absenceAfter(full, { present: true, absence: null })).toEqual({ absence: null, removed: true });
    expect(absenceAfter(full, { present: true, absence: half })).toEqual({ absence: half, removed: false });
    expect(absenceAfter(half, { present: true, absence: null })).toEqual({ absence: null, removed: false });
    expect(absenceAfter(half, { present: true })).toEqual({ absence: half, removed: false });
    expect(absenceAfter(null, { present: true })).toEqual({ absence: null, removed: false });
    // Never present with a whole day absent, whatever was kept.
    for (const kept of [full, half, null]) {
      const after = absenceAfter(kept, { present: true });
      expect(absenceProblem({ present: true, absence: after.absence })).toBeNull();
    }
  });

  it('asks the version read to replace a leave by no reason or unjustified — nothing else', () => {
    const unjustified = { kind: AbsenceKind.UNJUSTIFIED, part: AbsencePart.FULL };
    const unpaid = { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.HALF };
    expect(absenceOverwriteNeedsVersion(full, null)).toBe(true);
    expect(absenceOverwriteNeedsVersion(unpaid, unjustified)).toBe(true);
    expect(absenceOverwriteNeedsVersion(full, undefined)).toBe(false);
    expect(absenceOverwriteNeedsVersion(full, unpaid)).toBe(false);
    expect(absenceOverwriteNeedsVersion(unjustified, null)).toBe(false);
    expect(absenceOverwriteNeedsVersion(null, unjustified)).toBe(false);
  });

  it('asks the version read for a leave changed in any way — judged on what the day becomes', () => {
    const paidFull = { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL };
    const paidHalf = { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.HALF };
    const unpaidFull = { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL };
    const unjustified = { kind: AbsenceKind.UNJUSTIFIED, part: AbsencePart.FULL };
    // Another kind, another part, taken off, or turned to « not justified »: the version.
    expect(leaveChangeNeedsVersion(paidFull, { present: false, absence: unpaidFull })).toBe(true);
    expect(leaveChangeNeedsVersion(unpaidFull, { present: false, absence: paidFull })).toBe(true);
    expect(leaveChangeNeedsVersion(paidFull, { present: false, absence: paidHalf })).toBe(true);
    expect(leaveChangeNeedsVersion(paidFull, { present: false, absence: null })).toBe(true);
    expect(leaveChangeNeedsVersion(paidFull, { present: false, absence: unjustified })).toBe(true);
    // A « present » without absence takes a whole day of leave off: the version too.
    expect(leaveChangeNeedsVersion(paidFull, { present: true })).toBe(true);
    // The same leave sent again, or a PUT that leaves it as it was: nothing.
    expect(leaveChangeNeedsVersion(paidFull, { present: false, absence: { ...paidFull } })).toBe(false);
    expect(leaveChangeNeedsVersion(paidFull, { present: false })).toBe(false);
    expect(leaveChangeNeedsVersion(paidHalf, { present: true })).toBe(false);
    // Not a leave kept: never.
    expect(leaveChangeNeedsVersion(unjustified, { present: true })).toBe(false);
    expect(leaveChangeNeedsVersion(unjustified, { present: false, absence: null })).toBe(false);
    expect(leaveChangeNeedsVersion(null, { present: false, absence: paidFull })).toBe(false);
  });
});
