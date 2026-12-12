import type { ICreateExpense, IExpense, IExpenseEquipment, IExpenseWorker } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { uploadWorksitePhoto } from '@/shared/api/upload-photo';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';
import { saidApart } from '@/shared/lib/same-names';

/** Per account and worksite; in memory only, and not for long: amounts are never kept on the phone. */
export const expenseKeys = {
  mine: (accountId: string, worksiteId: string) => ['expenses', accountId, 'mine', worksiteId] as const,
  workers: (accountId: string, worksiteId: string) => ['expenses', accountId, 'workers', worksiteId] as const,
  machines: (accountId: string, worksiteId: string, on: string) => ['expenses', accountId, 'machines', worksiteId, on] as const,
};

/** The receipt's photo, sent to the worksite before the expense that points at it. */
export async function uploadReceipt(worksiteId: string, photo: PreparedPhoto, signal?: AbortSignal): Promise<string> {
  return uploadWorksitePhoto(worksiteId, 'expense_receipt', photo, signal);
}

/** Recorded once per `clientId`: sent again after a lost answer, the same expense comes back. */
export async function recordExpense(worksiteId: string, expense: ICreateExpense, signal?: AbortSignal): Promise<IExpense> {
  return (await apiClient.post<IExpense>(`/worksites/${encodeURIComponent(worksiteId)}/expenses`, expense, { signal })).data;
}

/** The caller's own expenses on the worksite. */
export async function fetchMyExpenses(worksiteId: string): Promise<IExpense[]> {
  return (await apiClient.get<IExpense[]>(`/worksites/${encodeURIComponent(worksiteId)}/expenses/mine`)).data;
}

/** Who an advance may go to: the worksite's active team, by name — nothing else of them. */
export async function fetchExpenseWorkers(worksiteId: string): Promise<IExpenseWorker[]> {
  const read = (await apiClient.get<IExpenseWorker[]>(`/worksites/${encodeURIComponent(worksiteId)}/expenses/workers`)).data;
  // Only what the picker shows: should the API ever say more of them, none of it is kept.
  return read.map(({ id, name, ...more }) => ({ id, name, ...saidApart(more) }));
}

/** The machines a fuel or repair expense of that day may pay: those assigned to the worksite then, in the API's order. */
export async function fetchExpenseMachines(worksiteId: string, on: string): Promise<IExpenseEquipment[]> {
  const read = (await apiClient.get<IExpenseEquipment[]>(`/worksites/${encodeURIComponent(worksiteId)}/expenses/equipment`, { params: { on } })).data;
  // As for the team: only what the picker shows.
  return read.map(({ id, designation, fleetNumber }) => ({ id, designation, fleetNumber }));
}
