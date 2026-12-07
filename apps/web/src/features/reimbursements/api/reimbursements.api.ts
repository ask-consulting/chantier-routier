import type { ICancelReimbursement, IRecordReimbursement, IReimbursement, IReimbursementBalances, IReimbursementDetail } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/** docs/21, step E: company-wide — read under `payroll:read`, paid back and cancelled under `payroll:manage` too. */

export function fetchBalances(): Promise<IReimbursementBalances> {
  return apiFetch<IReimbursementBalances>('/reimbursements/balances');
}

export function fetchBalance(userId: string): Promise<IReimbursementDetail> {
  return apiFetch<IReimbursementDetail>(`/reimbursements/balances/${encodeURIComponent(userId)}`);
}

export function recordReimbursement(body: IRecordReimbursement): Promise<IReimbursement> {
  return apiFetch<IReimbursement>('/reimbursements', { method: 'POST', data: body });
}

export function cancelReimbursement(id: string, body: ICancelReimbursement): Promise<IReimbursement> {
  return apiFetch<IReimbursement>(`/reimbursements/${encodeURIComponent(id)}/cancel`, { method: 'POST', data: body });
}
