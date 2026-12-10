import { PAYROLL_ERRORS, PAYROLL_REASON_MAX, type IPayrollLine, type IValidatePayrollLine } from '../interfaces/payroll.interface';
import { plainTextLength } from '../text/plain-text-length';

/**
 * Why a validation is refused before anything is read (docs/21), the same on
 * the screen and the API: an amount kept other than the one worked out with
 * no reason; a reason past `PAYROLL_REASON_MAX`. Null when it holds. Whether
 * the amount worked out is still that one is the API's, under the month's lock.
 */
export function payrollValidationProblem(body: IValidatePayrollLine): { field: 'reason'; code: string; params?: { max: number } } | null {
  const reason = body.reason?.trim() ?? '';
  if (reason !== '' && plainTextLength(reason) > PAYROLL_REASON_MAX) {
    return { field: 'reason', code: PAYROLL_ERRORS.reasonTooLong, params: { max: PAYROLL_REASON_MAX } };
  }
  if (body.retainedAmount !== body.computedAmount && reason === '') {
    return { field: 'reason', code: PAYROLL_ERRORS.reasonRequired };
  }
  return null;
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
