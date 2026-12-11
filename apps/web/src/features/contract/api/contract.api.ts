import type {
  IContractImportPreview,
  IContractImportOptions,
  IContractImportResult,
  ICorrectQuantity,
  ICreateContractItem,
  IContractItem,
  IContractSection,
  ILinearView,
  IQuantityCorrection,
  IQuantityEntry,
  IRecordQuantity,
  ITaskContractItem,
  ITaskContractItemShare,
  IUpdateContractItem,
  IWorksitePlan,
  IPutWorksiteContract,
  IPutWorksiteContractAmounts,
  IWorksiteContract,
  IWorksiteContractAmounts,
} from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/** The contract endpoints — the schedule of items, the tasks' shares, the quantities done — and the only place they live. */

export const contractKeys = {
  all: ['contract'] as const,
  items: (worksiteId: string) => [...contractKeys.all, 'items', worksiteId] as const,
  sections: (worksiteId: string) => [...contractKeys.all, 'sections', worksiteId] as const,
  shares: (taskId: string) => [...contractKeys.all, 'shares', taskId] as const,
  quantities: (worksiteId: string, taskId: string) => [...contractKeys.all, 'quantities', worksiteId, taskId] as const,
  corrections: (entryId: string) => [...contractKeys.all, 'corrections', entryId] as const,
  linear: (worksiteId: string, page: number) => [...contractKeys.all, 'linear', worksiteId, page] as const,
  sheet: (worksiteId: string) => [...contractKeys.all, 'sheet', worksiteId] as const,
  amounts: (worksiteId: string) => [...contractKeys.all, 'sheet', worksiteId, 'amounts'] as const,
};

/** Prices and amounts are absent without `budget:read` on the worksite: never computed here. */
export function fetchContractItems(worksiteId: string): Promise<IContractItem[]> {
  return apiFetch<IContractItem[]>(`/worksites/${encodeURIComponent(worksiteId)}/contract-items`);
}

/** The schedule's chapters, in the API's order (docs/28) — under `contract:read`. */
export function fetchContractSections(worksiteId: string): Promise<IContractSection[]> {
  return apiFetch<IContractSection[]>(`/worksites/${encodeURIComponent(worksiteId)}/contract-sections`);
}

export function createContractItem(worksiteId: string, data: ICreateContractItem): Promise<IContractItem> {
  return apiFetch<IContractItem>(`/worksites/${encodeURIComponent(worksiteId)}/contract-items`, { method: 'POST', data });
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

/** The entry as it should have been — 0 cancels it — and why; what it said before is kept. */
export function correctQuantity(entryId: string, data: ICorrectQuantity): Promise<IQuantityEntry> {
  return apiFetch<IQuantityEntry>(`/quantity-entries/${entryId}/corrections`, { method: 'POST', data });
}

export function fetchCorrections(entryId: string): Promise<IQuantityCorrection[]> {
  return apiFetch<IQuantityCorrection[]>(`/quantity-entries/${entryId}/corrections`);
}

/** The worksite's tasks, to pick the one quantities are recorded on — the endpoint called directly. */
export function fetchPlan(worksiteId: string): Promise<IWorksitePlan> {
  return apiFetch<IWorksitePlan>(`/worksites/${worksiteId}/plan`);
}

/** Layers a page of the linear view carries. */
export const LINEAR_PAGE_SIZE = 50;

/** Along the road, where each layer was planned and where it is done: metres, never money. */
export function fetchLinearView(worksiteId: string, page: number): Promise<ILinearView> {
  return apiFetch<ILinearView>(`/worksites/${worksiteId}/linear-view?page=${page}&limit=${LINEAR_PAGE_SIZE}`);
}

/** The spreadsheet, as the API takes it: one file, no field. */
function sheetForm(file: File): FormData {
  const form = new FormData();
  form.append('file', file, file.name);
  return form;
}

/** The sheet and quantity column chosen, in the query; none given, the API proposes. */
function importQuery(options: IContractImportOptions): string {
  const query = new URLSearchParams();
  if (options.sheet !== undefined) {
    query.set('sheet', String(options.sheet));
  }
  if (options.quantityColumn !== undefined) {
    query.set('quantityColumn', String(options.quantityColumn));
  }
  // Sent only when asked: left out, the lines at 0 are skipped (docs/28, B2).
  if (options.includeZeroRows) {
    query.set('includeZeroRows', 'true');
  }
  const text = query.toString();
  return text ? `?${text}` : '';
}

/** What importing the file would add — nothing written yet. */
export function previewContractImport(worksiteId: string, file: File, options: IContractImportOptions = {}): Promise<IContractImportPreview> {
  return apiFetch<IContractImportPreview>(`/worksites/${worksiteId}/contract-items/import/preview${importQuery(options)}`, {
    method: 'POST',
    data: sheetForm(file),
  });
}

/** The file's items added, all of them or none. */
export function importContractItems(worksiteId: string, file: File, options: IContractImportOptions = {}): Promise<IContractImportResult> {
  return apiFetch<IContractImportResult>(`/worksites/${worksiteId}/contract-items/import${importQuery(options)}`, {
    method: 'POST',
    data: sheetForm(file),
  });
}

/** The market sheet's facts (docs/28), `contract:read`: `null` while the worksite has none. Never its amounts, a read apart. */
export function fetchWorksiteContract(worksiteId: string): Promise<IWorksiteContract | null> {
  return apiFetch<IWorksiteContract | null>(`/worksites/${encodeURIComponent(worksiteId)}/contract`);
}

/** Creates the sheet (without `expectedUpdatedAt`) or replaces its facts: every one, each time. */
export function putWorksiteContract(worksiteId: string, data: IPutWorksiteContract): Promise<IWorksiteContract> {
  return apiFetch<IWorksiteContract>(`/worksites/${encodeURIComponent(worksiteId)}/contract`, { method: 'PUT', data });
}

/** The market sheet's amounts, in millimes (`contract:read` and `budget:read`): `null` without a sheet. Asked for only with `budget:read`. */
export function fetchWorksiteContractAmounts(worksiteId: string): Promise<IWorksiteContractAmounts | null> {
  return apiFetch<IWorksiteContractAmounts | null>(`/worksites/${encodeURIComponent(worksiteId)}/contract/amounts`);
}

/** The amount excluding tax alone, against the amounts' own date — never the facts'. */
export function putWorksiteContractAmounts(worksiteId: string, data: IPutWorksiteContractAmounts): Promise<IWorksiteContractAmounts> {
  return apiFetch<IWorksiteContractAmounts>(`/worksites/${encodeURIComponent(worksiteId)}/contract/amounts`, { method: 'PUT', data });
}
