import type { ICreateExpense, IExpense, IStoredFile } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/** The photo of a receipt, sent to the worksite before the expense that cites it. */
export async function uploadReceipt(worksiteId: string, file: File, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  // The kind first: the API reads it before the file.
  form.append('kind', 'expense_receipt');
  form.append('file', file, file.name);
  return (await apiFetch<IStoredFile>(`/worksites/${encodeURIComponent(worksiteId)}/files`, { method: 'POST', data: form, signal })).id;
}

/** Records an expense — or, under a key already sent, gives back the one recorded. */
export function recordExpense(worksiteId: string, body: ICreateExpense, signal?: AbortSignal): Promise<IExpense> {
  return apiFetch<IExpense>(`/worksites/${encodeURIComponent(worksiteId)}/expenses`, { method: 'POST', data: body, signal });
}
