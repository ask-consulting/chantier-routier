import { ApiError, PayBasis, PAYROLL_ERRORS } from '@chantia/shared';
import { describe, expect, it } from 'vitest';
import { currentPayOf, payBody, payFailure, payProblem } from './worker-pay';

const TODAY = '2026-12-11';
const refused = (code: string, field = 'pay') => new ApiError(400, 'x', [{ field, code, message: 'x' }]);

describe('a worker’s pay, as read', () => {
  it('reads the way and the amount, and an API that says only the hourly rate as by the hour', () => {
    expect(currentPayOf([{ workerId: 'w', hourlyRate: null, payBasis: PayBasis.MONTH, rate: 1_200_000 }], 'w')).toEqual({ payBasis: PayBasis.MONTH, rate: 1_200_000 });
    expect(currentPayOf([{ workerId: 'w', hourlyRate: 18_500 }], 'w')).toEqual({ payBasis: PayBasis.HOUR, rate: 18_500 });
  });

  it('says « to set » with null, and « not read » with undefined', () => {
    expect(currentPayOf([{ workerId: 'w', hourlyRate: null, payBasis: null, rate: null }], 'w')).toBeNull();
    expect(currentPayOf([{ workerId: 'w', hourlyRate: null }], 'w')).toBeNull();
    expect(currentPayOf([{ workerId: 'w', hourlyRate: 1 }], 'other')).toBeUndefined();
    expect(currentPayOf(undefined, 'w')).toBeUndefined();
  });
});

describe('the pay sent', () => {
  const sent = { payBasis: PayBasis.MONTH, rate: 1_200_000, effectiveFrom: TODAY, reason: '  embauche au mois  ' };

  it('gives a new worker the way and the amount only — it starts today', () => {
    expect(payBody(sent, undefined, false)).toEqual({ payBasis: PayBasis.MONTH, rate: 1_200_000 });
  });

  it('sends nothing when neither the way nor the amount changed', () => {
    expect(payBody(sent, { payBasis: PayBasis.MONTH, rate: 1_200_000 }, true)).toBeUndefined();
  });

  it('sends a change from its day, with its reason trimmed — none when blank', () => {
    expect(payBody(sent, { payBasis: PayBasis.HOUR, rate: 18_500 }, true)).toEqual({ payBasis: PayBasis.MONTH, rate: 1_200_000, effectiveFrom: TODAY, reason: 'embauche au mois' });
    expect(payBody({ ...sent, reason: ' ' }, null, true)).toEqual({ payBasis: PayBasis.MONTH, rate: 1_200_000, effectiveFrom: TODAY });
  });
});

describe('what keeps the pay from being sent — shared’s rule', () => {
  const hourly = { payBasis: PayBasis.HOUR, rate: 18_500 };

  it('sets a first pay with no reason, and asks one for a change', () => {
    expect(payProblem({ payBasis: PayBasis.DAY, rate: 50_000, effectiveFrom: TODAY }, null, TODAY)).toBeNull();
    expect(payProblem({ payBasis: PayBasis.HOUR, rate: 21_000, effectiveFrom: TODAY }, hourly, TODAY)).toBe('reasonRequired');
    expect(payProblem({ payBasis: PayBasis.HOUR, rate: 21_000, effectiveFrom: TODAY, reason: 'x' }, hourly, TODAY)).toBeNull();
  });

  it('starts another way today — only an amount may be dated later', () => {
    expect(payProblem({ payBasis: PayBasis.MONTH, rate: 1_200_000, effectiveFrom: '2027-01-01', reason: 'x' }, hourly, TODAY)).toBe('basisChangeFromToday');
    expect(payProblem({ payBasis: PayBasis.HOUR, rate: 21_000, effectiveFrom: '2027-01-01', reason: 'x' }, hourly, TODAY)).toBeNull();
    expect(payProblem({ payBasis: PayBasis.HOUR, rate: 21_000, effectiveFrom: '2026-12-10', reason: 'x' }, hourly, TODAY)).toBe('effectiveFromPast');
  });

  it('says nothing when no pay is sent', () => {
    expect(payProblem(undefined, hourly, TODAY)).toBeNull();
  });
});

describe('why the API refused the pay', () => {
  it.each([
    [PAYROLL_ERRORS.monthlyWorkerMode, 'monthlyWorkerMode'],
    [PAYROLL_ERRORS.basisChangeFromToday, 'basisChangeFromToday'],
    [PAYROLL_ERRORS.hourlyRateOnDaily, 'hourlyRateOnOther'],
    [PAYROLL_ERRORS.hourlyRateOnMonthly, 'hourlyRateOnOther'],
    [PAYROLL_ERRORS.rateInvalid, 'rateInvalid'],
  ])('reads %s', (code, key) => {
    expect(payFailure(refused(code))).toBe(key);
  });

  it('leaves any other refusal to the form', () => {
    expect(payFailure(refused('form.errors.stale', 'expectedUpdatedAt'))).toBeNull();
    expect(payFailure(new Error('network'))).toBeNull();
  });
});
