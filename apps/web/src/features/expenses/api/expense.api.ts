import type { ICancelExpense, IExpense, IExpenseEquipment, IExpenseReceipt, IExpenseWorker, ISubcontract } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/** The expense endpoints, and the only place they live. Plain functions; the hooks are in `expense.queries.ts`. */

/** A worksite's expenses, cancelled ones included — or only the caller's own (`mine`), for one who records without reading the rest. */
export function fetchExpenses(worksiteId: string, mine = false): Promise<IExpense[]> {
  return apiFetch<IExpense[]>(`/worksites/${encodeURIComponent(worksiteId)}/expenses${mine ? '/mine' : ''}`);
}

/** Who an advance may be given to: the worksite's active team, names only (`expense:record`). */
export function fetchExpenseWorkers(worksiteId: string): Promise<IExpenseWorker[]> {
  return apiFetch<IExpenseWorker[]>(`/worksites/${encodeURIComponent(worksiteId)}/expenses/workers`);
}

/** The worksite's contracts (`purchase:read`), for a payment that names one — the endpoint called directly: a feature does not import another one. */
export function fetchPayableContracts(worksiteId: string): Promise<ISubcontract[]> {
  return apiFetch<ISubcontract[]>(`/worksites/${encodeURIComponent(worksiteId)}/subcontracts`);
}

/** The machines assigned to the worksite on that day (`expense:record`), in the API's order. */
export function fetchExpenseEquipment(worksiteId: string, on: string): Promise<IExpenseEquipment[]> {
  return apiFetch<IExpenseEquipment[]>(`/worksites/${encodeURIComponent(worksiteId)}/expenses/equipment?${new URLSearchParams({ on })}`);
}

/** Cancelled, with its reason: an expense is never edited nor deleted. */
export function cancelExpense(id: string, body: ICancelExpense): Promise<IExpense> {
  return apiFetch<IExpense>(`/expenses/${encodeURIComponent(id)}/cancel`, { method: 'POST', data: body });
}

/** A short-lived link to the receipt's file. */
export function fetchReceipt(id: string): Promise<IExpenseReceipt> {
  return apiFetch<IExpenseReceipt>(`/expenses/${encodeURIComponent(id)}/receipt`);
}
