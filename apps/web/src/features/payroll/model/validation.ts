import {
  ApiError,
  PAYROLL_ERRORS,
  payrollValidationProblem,
  type IPayrollLine,
  type IPayrollLineValidation,
  type IValidatePayrollLine,
  type PayrollLineStatus,
} from '@chantia/shared';

/**
 * A line of the month as the accountant validates it (docs/21, « Mode de
 * paie »): what `IPayrollLine` carries optionally, made sure.
 */
export type IPayrollLineToValidate = IPayrollLine & {
  status: PayrollLineStatus;
  computedAmount: number;
  validation: IPayrollLineValidation | null;
  untypedAbsences: number;
  absencesRemovedByPresence: number;
};

/**
 * The line as the accountant validates it — or `null` from an API that does
 * not say its status yet: the screen then stays the one before validation.
 */
export function toValidate(line: IPayrollLine): IPayrollLineToValidate | null {
  const { status, computedAmount } = line;
  if ((status !== 'proposed' && status !== 'validated') || typeof computedAmount !== 'number') {
    return null;
  }
  return {
    ...line,
    status,
    computedAmount,
    validation: line.validation ?? null,
    untypedAbsences: line.untypedAbsences ?? 0,
    absencesRemovedByPresence: line.absencesRemovedByPresence ?? 0,
  };
}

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

/** What keeps the accountant's form from being sent, before the API says it — shared's rule, the API's own (`payrollValidationProblem`). */
export type ValidationProblem = 'reasonRequired' | 'reasonTooLong' | 'notAnAmount';

export function validationProblem(computedAmount: number, retainedAmount: number | null, reason: string): ValidationProblem | null {
  // Not read as an amount at all: shared's rule has nothing to say of it.
  if (retainedAmount === null) {
    return 'notAnAmount';
  }
  const problem = payrollValidationProblem({ computedAmount, retainedAmount, reason });
  if (problem === null) {
    return null;
  }
  if (problem.code === PAYROLL_ERRORS.reasonTooLong) return 'reasonTooLong';
  if (problem.code === PAYROLL_ERRORS.reasonRequired) return 'reasonRequired';
  return 'notAnAmount';
}

/** The body sent: the amount read with it, for the API to refuse it if the pay moved meanwhile; a reason only when there is one. */
export function validationBody(computedAmount: number, retainedAmount: number, reason: string): IValidatePayrollLine {
  const said = reason.trim();
  return said === '' ? { computedAmount, retainedAmount } : { computedAmount, retainedAmount, reason: said };
}

export type ValidateFailure =
  | { kind: 'computedChanged'; computed: number | null }
  | { kind: 'reasonRequired' | 'reasonTooLong' | 'notAnAmount' | 'monthClosed' | 'ownLine' | 'forbidden' | 'failed' };

/** Why the API refused a validation, by its code. */
export function validateFailure(error: unknown): ValidateFailure {
  if (!(error instanceof ApiError)) {
    return { kind: 'failed' };
  }
  const field = (error.fields ?? []).find((one) => (Object.values(PAYROLL_ERRORS) as string[]).includes(one.code));
  if (field?.code === PAYROLL_ERRORS.computedChanged) {
    const computed = (field.params as { computed?: unknown } | undefined)?.computed;
    return { kind: 'computedChanged', computed: typeof computed === 'number' ? computed : null };
  }
  if (field?.code === PAYROLL_ERRORS.reasonRequired) return { kind: 'reasonRequired' };
  if (field?.code === PAYROLL_ERRORS.reasonTooLong) return { kind: 'reasonTooLong' };
  if (field?.code === PAYROLL_ERRORS.retainedAmountInvalid) return { kind: 'notAnAmount' };
  if (field?.code === PAYROLL_ERRORS.monthClosed) return { kind: 'monthClosed' };
  // A 403 of its own: the right is held, the line is the caller's (provisional decision of the tech lead, 2026-12-11).
  if (field?.code === PAYROLL_ERRORS.ownLine) return { kind: 'ownLine' };
  return { kind: error.status === 403 ? 'forbidden' : 'failed' };
}

/** A closing refused for lines still to validate: who, by name, in the API's order. Else null. */
export function linesToValidate(error: unknown): { workerId: string; workerName: string }[] | null {
  if (!(error instanceof ApiError)) {
    return null;
  }
  const field = (error.fields ?? []).find((one) => one.code === PAYROLL_ERRORS.linesToValidate);
  const workers = (field?.params as { workers?: unknown } | undefined)?.workers;
  if (!Array.isArray(workers)) {
    return null;
  }
  return workers.filter(
    (one): one is { workerId: string; workerName: string } =>
      typeof one === 'object' && one !== null && typeof (one as { workerId?: unknown }).workerId === 'string' && typeof (one as { workerName?: unknown }).workerName === 'string',
  );
}
