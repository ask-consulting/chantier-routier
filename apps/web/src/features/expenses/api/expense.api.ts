import type { ICancelExpense, IExpense, IExpenseReceipt } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/** The expense endpoints, and the only place they live. Plain functions; the hooks are in `expense.queries.ts`. */

/** A worksite's expenses, cancelled ones included — or only the caller's own (`mine`), for one who records without reading the rest. */
export function fetchExpenses(worksiteId: string, mine = false): Promise<IExpense[]> {
  return apiFetch<IExpense[]>(`/worksites/${encodeURIComponent(worksiteId)}/expenses${mine ? '/mine' : ''}`);
}

/** Cancelled, with its reason: an expense is never edited nor deleted. */
export function cancelExpense(id: string, body: ICancelExpense): Promise<IExpense> {
  return apiFetch<IExpense>(`/expenses/${encodeURIComponent(id)}/cancel`, { method: 'POST', data: body });
}

/** A short-lived link to the receipt's file. */
export function fetchReceipt(id: string): Promise<IExpenseReceipt> {
  return apiFetch<IExpenseReceipt>(`/expenses/${encodeURIComponent(id)}/receipt`);
}
