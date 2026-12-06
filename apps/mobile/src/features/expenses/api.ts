import type { ICreateExpense, IExpense, IStoredFile } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';

/** Per account and worksite; in memory only, and not for long: amounts are never kept on the phone. */
export const expenseKeys = {
  mine: (accountId: string, worksiteId: string) => ['expenses', accountId, 'mine', worksiteId] as const,
};

/** The receipt's photo, sent to the worksite before the expense that points at it. */
export async function uploadReceipt(worksiteId: string, photo: PreparedPhoto, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  // The kind first: the API reads it before the file.
  form.append('kind', 'expense_receipt');
  form.append('file', { uri: photo.uri, name: photo.name, type: 'image/jpeg' } as unknown as Blob);
  return (await apiClient.post<IStoredFile>(`/worksites/${encodeURIComponent(worksiteId)}/files`, form, { signal })).data.id;
}

/** Recorded once per `clientId`: sent again after a lost answer, the same expense comes back. */
export async function recordExpense(worksiteId: string, expense: ICreateExpense, signal?: AbortSignal): Promise<IExpense> {
  return (await apiClient.post<IExpense>(`/worksites/${encodeURIComponent(worksiteId)}/expenses`, expense, { signal })).data;
}

/** The caller's own expenses on the worksite. */
export async function fetchMyExpenses(worksiteId: string): Promise<IExpense[]> {
  return (await apiClient.get<IExpense[]>(`/worksites/${encodeURIComponent(worksiteId)}/expenses/mine`)).data;
}
