import type { IPayrollMonth, IPayStatement } from '@chantia/shared';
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
