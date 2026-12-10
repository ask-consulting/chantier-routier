import type { IPayrollMonth, IPayStatement } from '@chantia/shared';
import type { IValidatePayrollLine } from '../model/validation';
import { apiFetch } from '@/shared/api/http-client';

/** PROVISIONAL routes (docs/21): the back names them in its contract. `payroll:read`; closing, `payroll:manage`. */

export function fetchPayrollMonth(month: string): Promise<IPayrollMonth> {
  return apiFetch<IPayrollMonth>(`/payroll/${encodeURIComponent(month)}`);
}

export function fetchPayStatement(month: string, workerId: string): Promise<IPayStatement> {
  return apiFetch<IPayStatement>(`/payroll/${encodeURIComponent(month)}/workers/${encodeURIComponent(workerId)}`);
}

/** Freezes the month: a day of it corrected later goes to the next open month. */
export function closePayrollMonth(month: string): Promise<IPayrollMonth> {
  return apiFetch<IPayrollMonth>(`/payroll/${encodeURIComponent(month)}/close`, { method: 'POST', data: {} });
}

/** The accountant's word on a line (`payroll:validate`): the amount read with it, the one retained, why when they differ. */
export function validatePayrollLine(month: string, workerId: string, body: IValidatePayrollLine): Promise<unknown> {
  return apiFetch<unknown>(`/payroll/${encodeURIComponent(month)}/lines/${encodeURIComponent(workerId)}/validate`, { method: 'POST', data: body });
}
