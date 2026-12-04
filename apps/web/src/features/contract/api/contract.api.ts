import type {
  ICreateContractItem,
  IContractItem,
  IQuantityEntry,
  IRecordQuantity,
  ITaskContractItem,
  ITaskContractItemShare,
  IUpdateContractItem,
  IWorksitePlan,
} from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/** The contract endpoints — the schedule of items, the tasks' shares, the quantities done — and the only place they live. */

export const contractKeys = {
  all: ['contract'] as const,
  items: (worksiteId: string) => [...contractKeys.all, 'items', worksiteId] as const,
  shares: (taskId: string) => [...contractKeys.all, 'shares', taskId] as const,
  quantities: (worksiteId: string, taskId: string) => [...contractKeys.all, 'quantities', worksiteId, taskId] as const,
};

/** Prices and amounts are absent without `budget:read` on the worksite: never computed here. */
export function fetchContractItems(worksiteId: string): Promise<IContractItem[]> {
  return apiFetch<IContractItem[]>(`/worksites/${worksiteId}/contract-items`);
}

export function createContractItem(worksiteId: string, data: ICreateContractItem): Promise<IContractItem> {
  return apiFetch<IContractItem>(`/worksites/${worksiteId}/contract-items`, { method: 'POST', data });
}

export function updateContractItem(id: string, data: IUpdateContractItem): Promise<IContractItem> {
  return apiFetch<IContractItem>(`/contract-items/${id}`, { method: 'PATCH', data });
}

export function deleteContractItem(id: string): Promise<void> {
  return apiFetch<void>(`/contract-items/${id}`, { method: 'DELETE' });
}

export function fetchTaskShares(taskId: string): Promise<ITaskContractItem[]> {
  return apiFetch<ITaskContractItem[]>(`/worksite-tasks/${taskId}/contract-items`);
}

export function setTaskShares(taskId: string, items: ITaskContractItemShare[]): Promise<ITaskContractItem[]> {
  return apiFetch<ITaskContractItem[]>(`/worksite-tasks/${taskId}/contract-items`, { method: 'PUT', data: { items } });
}

export function fetchQuantities(worksiteId: string, taskId: string): Promise<IQuantityEntry[]> {
  return apiFetch<IQuantityEntry[]>(`/worksites/${worksiteId}/quantities?taskId=${encodeURIComponent(taskId)}`);
}

export function recordQuantity(shareId: string, data: IRecordQuantity): Promise<IQuantityEntry> {
  return apiFetch<IQuantityEntry>(`/task-contract-items/${shareId}/quantities`, { method: 'POST', data });
}

/** The worksite's tasks, to pick the one quantities are recorded on — the endpoint called directly. */
export function fetchPlan(worksiteId: string): Promise<IWorksitePlan> {
  return apiFetch<IWorksitePlan>(`/worksites/${worksiteId}/plan`);
}
