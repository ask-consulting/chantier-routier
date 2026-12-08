import type { IQuantityEntry, IRecordQuantity, ITaskContractItem } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';

/** A task's share of an item, as the phone holds it: never a price (docs/20 §10). */
export type TaskItem = Omit<ITaskContractItem, 'unitPrice' | 'plannedValue'>;

/** By account: what one account read is never shown to the next. */
export const quantityKeys = {
  items: (accountId: string, taskId: string) => ['quantities', accountId, 'items', taskId] as const,
  recent: (accountId: string, worksiteId: string, taskId: string) => ['quantities', accountId, 'recent', worksiteId, taskId] as const,
};

/** The items a task covers — the prices a `budget:read` caller is given dropped on arrival, never kept nor shown. */
export async function fetchTaskItems(taskId: string): Promise<TaskItem[]> {
  const items = (await apiClient.get<ITaskContractItem[]>(`/worksite-tasks/${encodeURIComponent(taskId)}/contract-items`)).data;
  return items.map(({ unitPrice: _price, plannedValue: _value, ...item }) => item);
}

/** The task's latest quantities (newest first): what was entered today is shown before entering it again. */
export async function fetchRecentQuantities(worksiteId: string, taskId: string): Promise<IQuantityEntry[]> {
  return (await apiClient.get<IQuantityEntry[]>(`/worksites/${encodeURIComponent(worksiteId)}/quantities`, { params: { taskId } })).data;
}

/** Recorded once, never changed afterwards: the task's progress follows. Sent again under its `clientId`, the same entry comes back (200). */
export async function recordQuantity(shareId: string, entry: IRecordQuantity, signal?: AbortSignal): Promise<IQuantityEntry> {
  return (await apiClient.post<IQuantityEntry>(`/task-contract-items/${encodeURIComponent(shareId)}/quantities`, entry, { signal })).data;
}
