import { PayBasis } from '../enums/plan.enums';
import { PAYROLL_AMOUNT_MAX, PAYROLL_ERRORS, PAYROLL_REASON_MAX, type IPayrollLine, type IValidatePayrollLine } from '../interfaces/payroll.interface';
import type { IChangeWorkerPay } from '../interfaces/worker.interface';
import { plainTextLength } from '../text/plain-text-length';

export type PayrollProblem = { field: string; code: string; params?: { max: number } };

/**
 * An amount of pay: whole millimes, at most `PAYROLL_AMOUNT_MAX` — from 0, or
 * above it (`aboveZero`: a rate), or from −`PAYROLL_AMOUNT_MAX` (`signed`: a
 * month's base, below 0 when the advances pass what was earned). Never a float.
 */
export function isPayrollAmount(amount: unknown, { aboveZero = false, signed = false } = {}): amount is number {
  const least = signed ? -PAYROLL_AMOUNT_MAX : aboveZero ? 1 : 0;
  return typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= least && amount <= PAYROLL_AMOUNT_MAX;
}

/**
 * A month's base as typed, in millimes — read as an expense's amount is (a
 * comma or a point before at most three decimals, no thousands separator),
 * with a sign in front allowed: « - » or « − ». Held to what the API takes
 * (`isPayrollAmount`, `signed`); null otherwise. The web and the phone read it the same way.
 */
export function parsePayrollAmount(input: string): number | null {
  const match = /^([-\u2212]?)(\d+)(?:[.,](\d{1,3}))?$/.exec(input.trim());
  if (!match) {
    return null;
  }
  const [, sign = '', whole = '', decimals = ''] = match;
  // A very long run of digits loses precision here, but only far past the bound: refused.
  const size = Number(whole) * 1000 + Number(decimals.padEnd(3, '0'));
  const millimes = sign === '' ? size : -size;
  // « -0 » is 0, never a negative zero sent.
  return isPayrollAmount(millimes, { signed: true }) ? millimes + 0 : null;
}

function reasonProblem(reason: string, field: string, required: boolean): PayrollProblem | null {
  if (reason !== '' && plainTextLength(reason) > PAYROLL_REASON_MAX) {
    return { field, code: PAYROLL_ERRORS.reasonTooLong, params: { max: PAYROLL_REASON_MAX } };
  }
  return required && reason === '' ? { field, code: PAYROLL_ERRORS.reasonRequired } : null;
}

/**
 * Why a validation is refused before anything is read (docs/21), the same on
 * the screen and the API: an amount kept out of bounds; an amount kept other
 * than the one worked out with no reason; a reason past `PAYROLL_REASON_MAX`.
 * Null when it holds. Whether the amount worked out is still that one is the
 * API's, under the month's lock.
 */
export function payrollValidationProblem(body: IValidatePayrollLine): PayrollProblem | null {
  if (!isPayrollAmount(body.retainedAmount, { signed: true })) {
    return { field: 'retainedAmount', code: PAYROLL_ERRORS.retainedAmountInvalid, params: { max: PAYROLL_AMOUNT_MAX } };
  }
  return reasonProblem(body.reason?.trim() ?? '', 'reason', body.retainedAmount !== body.computedAmount);
}

/**
 * Why a worker's pay sent is refused (docs/21), the same on the screen and the
 * API. `current` is the file's way of paying, `null` at the creation; `today`
 * the site's (`siteToday`). `hourlyRate` never goes with `pay`, nor on a worker
 * paid by the month or the day; a change needs its reason, the creation does not.
 */
export function workerPayProblem(
  body: { hourlyRate?: number | null; pay?: Partial<IChangeWorkerPay> },
  current: { payBasis?: PayBasis | null } | null,
  today: string,
): PayrollProblem | null {
  // `null` is read here as no rate sent, so as to conflict with nothing: the
  // API refuses it before (400 on `hourlyRate`), and never takes it as « no pay ».
  const hourlyRate = body.hourlyRate ?? undefined;
  if (body.pay !== undefined && hourlyRate !== undefined) {
    return { field: 'pay', code: PAYROLL_ERRORS.payAndHourlyRate };
  }
  if (hourlyRate !== undefined && current?.payBasis === PayBasis.MONTH) {
    return { field: 'hourlyRate', code: PAYROLL_ERRORS.hourlyRateOnMonthly };
  }
  if (hourlyRate !== undefined && current?.payBasis === PayBasis.DAY) {
    return { field: 'hourlyRate', code: PAYROLL_ERRORS.hourlyRateOnDaily };
  }
  // Bounded as `pay.rate` and `ck_workers_rate`: past them, a 400 — not the base's refusal.
  if (hourlyRate !== undefined && !isPayrollAmount(hourlyRate, { aboveZero: true })) {
    return { field: 'hourlyRate', code: PAYROLL_ERRORS.rateInvalid, params: { max: PAYROLL_AMOUNT_MAX } };
  }
  if (body.pay === undefined) {
    return null;
  }
  if (!isPayrollAmount(body.pay.rate, { aboveZero: true })) {
    return { field: 'pay.rate', code: PAYROLL_ERRORS.rateInvalid, params: { max: PAYROLL_AMOUNT_MAX } };
  }
  if (body.pay.effectiveFrom !== undefined && body.pay.effectiveFrom < today) {
    return { field: 'pay.effectiveFrom', code: PAYROLL_ERRORS.effectiveFromPast };
  }
  // Another way of paying starts today: dated later, the assignments made
  // meanwhile the old way would contradict the file on its day.
  if (body.pay.effectiveFrom !== undefined && body.pay.effectiveFrom > today && current?.payBasis != null && body.pay.payBasis !== current.payBasis) {
    return { field: 'pay.effectiveFrom', code: PAYROLL_ERRORS.basisChangeFromToday };
  }
  return reasonProblem(body.pay.reason?.trim() ?? '', 'pay.reason', current !== null);
}

/**
 * The base a line's net starts from (docs/21): the amount kept on a line
 * validated, the one worked out on a line proposed — even one come back to
 * it, whose last validation no longer counts.
 */
export function retainedBase(line: Pick<IPayrollLine, 'status' | 'computedAmount' | 'validation'>): number | null {
  if (line.status === 'validated' && line.validation) {
    return line.validation.retainedAmount;
  }
  return line.computedAmount ?? null;
}
