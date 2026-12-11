import { describe, expect, it } from 'vitest';
import { ApiError, PAYROLL_AMOUNT_MAX, type IPayrollLine } from '@chantia/shared';
import { linesToValidate, moved, validateFailure, validationBody, validationProblem, type IPayrollLineToValidate } from './validation';

const base: IPayrollLine = {
  workerId: 'w1', workerName: 'Hedi Jaziri', presentDays: 20, hours: 160, extraHours: 0, gross: 900_000, lumpSums: 0,
  reimbursements: 0, advances: 100_000, carriedOwed: 0, regularization: 0, net: 800_000, owedNext: 0,
  unvalidatedDays: 0, unratedDays: 0, pendingLumpSumTasks: 0,
};
const line = (over: Partial<IPayrollLineToValidate>): IPayrollLineToValidate => ({ ...base, status: 'proposed', computedAmount: 800_000, validation: null, untypedAbsences: 0, absencesRemovedByPresence: 0, ...over });
const validation = (computedAmount: number) => ({ computedAmount, retainedAmount: computedAmount, reason: null, by: { id: 'u1', label: 'Amel' }, at: '2026-12-10T09:00:00Z' });

describe('a line validated, then worked out again', () => {
  it('says what it moved by — only on a line back to proposed', () => {
    expect(moved(line({ validation: validation(750_000) }))).toBe(50_000);
    expect(moved(line({ validation: validation(850_000) }))).toBe(-50_000);
    expect(moved(line({ validation: validation(800_000) }))).toBeNull();
    expect(moved(line({ status: 'validated', validation: validation(750_000) }))).toBeNull();
    expect(moved(line({}))).toBeNull();
  });
});

describe('the accountant’s form', () => {
  it('a corrected amount wants its reason; the computed one does not', () => {
    expect(validationProblem(800_000, 800_000, '')).toBeNull();
    expect(validationProblem(800_000, 780_000, '  ')).toBe('reasonRequired');
    expect(validationProblem(800_000, 780_000, 'Prime de panier')).toBeNull();
  });

  it('a reason past 500 characters, counted as the API counts them', () => {
    expect(validationProblem(800_000, 780_000, 'a'.repeat(500))).toBeNull();
    expect(validationProblem(800_000, 780_000, 'a'.repeat(501))).toBe('reasonTooLong');
    expect(validationProblem(800_000, 780_000, '\u{1F680}'.repeat(500))).toBeNull();
  });

  it('an amount that is not one: missing, past the bound either way, a fraction of a millime', () => {
    expect(validationProblem(800_000, null, '')).toBe('notAnAmount');
    expect(validationProblem(800_000, -PAYROLL_AMOUNT_MAX - 1, 'x')).toBe('notAnAmount');
    expect(validationProblem(800_000, PAYROLL_AMOUNT_MAX + 1, 'x')).toBe('notAnAmount');
    // Below 0 is a base: the advances past what was earned.
    expect(validationProblem(-60_000, -60_000, '')).toBeNull();
    expect(validationProblem(-60_000, -70_000, '')).toBe('reasonRequired');
    expect(validationProblem(800_000, 0.5, 'x')).toBe('notAnAmount');
    expect(validationProblem(800_000, 0, 'Absent tout le mois')).toBeNull();
  });

  it('sends the amount read with it, and a reason only when there is one', () => {
    expect(validationBody(800_000, 800_000, '  ')).toEqual({ computedAmount: 800_000, retainedAmount: 800_000 });
    expect(validationBody(800_000, 780_000, ' Prime ')).toEqual({ computedAmount: 800_000, retainedAmount: 780_000, reason: 'Prime' });
  });
});

describe('what the API said', () => {
  const refused = (status: number, code: string, field: string, params?: Record<string, unknown>) => new ApiError(status, 'x', [{ field, code, message: 'x', params } as never]);

  it.each([
    [refused(409, 'payroll.errors.computedChanged', 'computedAmount', { computed: 810_000 }), { kind: 'computedChanged', computed: 810_000 }],
    [refused(400, 'payroll.errors.reasonRequired', 'reason'), { kind: 'reasonRequired' }],
    [refused(400, 'payroll.errors.reasonTooLong', 'reason', { max: 500 }), { kind: 'reasonTooLong' }],
    [refused(409, 'payroll.errors.monthClosed', 'month'), { kind: 'monthClosed' }],
    // The reimbursements' own code is not the pay's.
    [refused(409, 'reimbursements.errors.monthClosed', 'month'), { kind: 'failed' }],
    [new ApiError(403, 'x'), { kind: 'forbidden' }],
    [new ApiError(500, 'x'), { kind: 'failed' }],
    [new Error('network'), { kind: 'failed' }],
  ])('%#', (error, failure) => {
    expect(validateFailure(error)).toEqual(failure);
  });

  it('a closing refused for lines to validate names who, in the API’s order — and nothing else', () => {
    const error = refused(409, 'payroll.errors.linesToValidate', 'month', { workers: [{ workerId: 'w2', workerName: 'Sami' }, { workerId: 'w1', workerName: 'Hedi' }, { workerId: 3 }] });
    expect(linesToValidate(error)).toEqual([{ workerId: 'w2', workerName: 'Sami' }, { workerId: 'w1', workerName: 'Hedi' }]);
    expect(linesToValidate(refused(409, 'payroll.errors.notReady', 'month'))).toBeNull();
  });
});
