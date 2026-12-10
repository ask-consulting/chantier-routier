import { ApiError, plainTextLength, type IPayrollLine, type Permission } from '@chantia/shared';

/*
 * Local until the back's shared PR (docs/21, « Mode de paie », step 1): the
 * names agreed with the back on 2026-12-10. Swapped for `@chantia/shared`'s
 * the day it is merged — nothing here outlives that.
 */
export type PayrollLineStatus = 'proposed' | 'validated';
export interface IPayrollLineValidation {
  computedAmount: number;
  retainedAmount: number;
  reason: string | null;
  /** `null` when the author's account is gone, as a closing with no author. */
  by: { id: string; label: string } | null;
  at: string;
}
export interface IPayrollLineToValidate extends IPayrollLine {
  status: PayrollLineStatus;
  /** The month's own base, worked out now: gross + lump sums + reimbursements − advances — never the carry nor the regularization. */
  computedAmount: number;
  /** The last validation — kept on a line back to `proposed`, for the gap to be said. */
  validation: IPayrollLineValidation | null;
  untypedAbsences: number;
}
export interface IValidatePayrollLine {
  computedAmount: number;
  retainedAmount: number;
  reason?: string;
}
export const PAYROLL_REASON_MAX = 500;
/** A company privilege (docs/21): `Permission.PAYROLL_VALIDATE` once shared has it. */
export const PAYROLL_VALIDATE = 'payroll:validate' as Permission;

/**
 * The line as the accountant validates it — or `null` from an API that does
 * not say its status yet: the screen then stays the one before validation.
 */
export function toValidate(line: IPayrollLine): IPayrollLineToValidate | null {
  const carried = line as Partial<IPayrollLineToValidate>;
  return (carried.status === 'proposed' || carried.status === 'validated') && typeof carried.computedAmount === 'number' ? (line as IPayrollLineToValidate) : null;
}
const CODES = {
  computedChanged: 'payroll.errors.computedChanged',
  reasonRequired: 'payroll.errors.reasonRequired',
  reasonTooLong: 'payroll.errors.reasonTooLong',
  linesToValidate: 'payroll.errors.linesToValidate',
  monthClosed: 'payroll.errors.monthClosed',
} as const;

/**
 * Validated once and worked out again since — a day corrected, a rate
 * changed: what it moved by, for the accountant to see before validating
 * again. `null` when nothing moved, or never validated.
 */
export function moved(line: IPayrollLineToValidate): number | null {
  if (line.status !== 'proposed' || line.validation === null) {
    return null;
  }
  const by = line.computedAmount - line.validation.computedAmount;
  return by === 0 ? null : by;
}

/** What keeps the accountant's form from being sent, before the API says it: a corrected amount wants its reason, a reason fits 500 characters. */
export type ValidationProblem = 'reasonRequired' | 'reasonTooLong' | 'notAnAmount';

export function validationProblem(computedAmount: number, retainedAmount: number | null, reason: string): ValidationProblem | null {
  if (retainedAmount === null || !Number.isSafeInteger(retainedAmount) || retainedAmount < 0) {
    return 'notAnAmount';
  }
  if (plainTextLength(reason.trim()) > PAYROLL_REASON_MAX) {
    return 'reasonTooLong';
  }
  if (retainedAmount !== computedAmount && reason.trim() === '') {
    return 'reasonRequired';
  }
  return null;
}

/** The body sent: the amount read with it, for the API to refuse it if the pay moved meanwhile; a reason only when there is one. */
export function validationBody(computedAmount: number, retainedAmount: number, reason: string): IValidatePayrollLine {
  const said = reason.trim();
  return said === '' ? { computedAmount, retainedAmount } : { computedAmount, retainedAmount, reason: said };
}

export type ValidateFailure =
  | { kind: 'computedChanged'; computed: number | null }
  | { kind: 'reasonRequired' | 'reasonTooLong' | 'monthClosed' | 'forbidden' | 'failed' };

/** Why the API refused a validation, by its code. */
export function validateFailure(error: unknown): ValidateFailure {
  if (!(error instanceof ApiError)) {
    return { kind: 'failed' };
  }
  const field = (error.fields ?? []).find((one) => Object.values(CODES).includes(one.code as never));
  if (field?.code === CODES.computedChanged) {
    const computed = (field.params as { computed?: unknown } | undefined)?.computed;
    return { kind: 'computedChanged', computed: typeof computed === 'number' ? computed : null };
  }
  if (field?.code === CODES.reasonRequired) return { kind: 'reasonRequired' };
  if (field?.code === CODES.reasonTooLong) return { kind: 'reasonTooLong' };
  if (field?.code === CODES.monthClosed) return { kind: 'monthClosed' };
  return { kind: error.status === 403 ? 'forbidden' : 'failed' };
}

/** A closing refused for lines still to validate: who, by name, in the API's order. Else null. */
export function linesToValidate(error: unknown): { workerId: string; workerName: string }[] | null {
  if (!(error instanceof ApiError)) {
    return null;
  }
  const field = (error.fields ?? []).find((one) => one.code === CODES.linesToValidate);
  const workers = (field?.params as { workers?: unknown } | undefined)?.workers;
  if (!Array.isArray(workers)) {
    return null;
  }
  return workers.filter(
    (one): one is { workerId: string; workerName: string } =>
      typeof one === 'object' && one !== null && typeof (one as { workerId?: unknown }).workerId === 'string' && typeof (one as { workerName?: unknown }).workerName === 'string',
  );
}
