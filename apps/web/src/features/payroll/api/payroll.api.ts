import type { IPayrollMonth, IPayrollSettings, IPayStatement, IValidatePayrollLine } from '@chantia/shared';
import { apiClient, apiFetch } from '@/shared/api/http-client';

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

/** The company's pay settings (`payroll:read`): the salary change rule, and the employer charge rate once the API sends it. */
export function fetchPayrollSettings(): Promise<IPayrollSettings> {
  return apiFetch<IPayrollSettings>('/payroll/settings');
}

/** `payroll:manage`. The whole settings go back: the rule as read, unchanged, and the rate typed. */
export function savePayrollSettings(body: IPayrollSettings): Promise<IPayrollSettings> {
  return apiFetch<IPayrollSettings>('/payroll/settings', { method: 'PUT', data: body });
}

/**
 * The month for the accountant (docs/34 §3): a CSV, asked with the session's
 * token in its header — never in the address — and handed to the browser as
 * a blob, never kept. A closed month only: an open one is 409 `notClosed`.
 */
export async function fetchPayrollExport(month: string): Promise<Blob> {
  const response = await apiClient.get<Blob>(`/payroll/${encodeURIComponent(month)}/export.csv`, { responseType: 'blob' });
  return response.data;
}
