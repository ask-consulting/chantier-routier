import { describe, expect, it } from 'vitest';
import { COMPANY_PRIVILEGES } from '../access/permission-catalog';
import { AbsencePart, AbsenceKind } from '../enums/plan.enums';
import { Permission } from '../enums/permission.enums';
import { absenceProblem, ATTENDANCE_ABSENCE_ERRORS } from '../interfaces/attendance.interface';
import { PAYROLL_ERRORS, PAYROLL_REASON_MAX } from '../interfaces/payroll.interface';
import { payrollValidationProblem, retainedBase } from './payroll-validation';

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
