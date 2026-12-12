import type {
  ICreateSubcontract,
  ICreateSubcontractStatement,
  ISubcontract,
  ISubcontractAmendment,
  ISubcontractStatement,
  ISupplier,
  IUpdateSubcontract,
} from '@chantia/shared';
import { apiFetch, type Paginated } from '@/shared/api/http-client';

/** The subcontract endpoints of docs/35 §5, and the only place they live. */

export const subcontractKeys = {
  all: ['subcontracts'] as const,
  forWorksite: (worksiteId: string) => [...subcontractKeys.all, 'worksite', worksiteId] as const,
  /** Under the contracts: a statement or an amendment refreshes the list's money and the history at once. */
  statements: (subcontractId: string) => [...subcontractKeys.all, 'statements', subcontractId] as const,
  amendments: (subcontractId: string) => [...subcontractKeys.all, 'amendments', subcontractId] as const,
  /** The same key as the purchases' picker: one read of the directory for both. */
  supplierOptions: () => ['suppliers', 'options'] as const,
};

const one = (id: string) => `/subcontracts/${encodeURIComponent(id)}`;

/** The money is absent without `budget:read` on the worksite: the API builds the answer from a list of allowed fields. */
export function fetchSubcontracts(worksiteId: string): Promise<ISubcontract[]> {
  return apiFetch<ISubcontract[]>(`/worksites/${worksiteId}/subcontracts`);
}

export function createSubcontract(worksiteId: string, data: ICreateSubcontract): Promise<{ id: string }> {
  return apiFetch<{ id: string }>(`/worksites/${worksiteId}/subcontracts`, { method: 'POST', data });
}

/** An amendment (`amount` with its reason), or the label. 204. */
export function updateSubcontract(id: string, data: IUpdateSubcontract): Promise<void> {
  return apiFetch<void>(one(id), { method: 'PATCH', data });
}

/** Only a contract with nothing on it: 409 `subcontractInUse` otherwise. 204. */
export function deleteSubcontract(id: string): Promise<void> {
  return apiFetch<void>(one(id), { method: 'DELETE' });
}

/** Newest first; each one's amount only with `budget:read`. */
export function fetchStatements(id: string): Promise<ISubcontractStatement[]> {
  return apiFetch<ISubcontractStatement[]>(`${one(id)}/statements`);
}

export function createStatement(id: string, data: ICreateSubcontractStatement): Promise<unknown> {
  return apiFetch<unknown>(`${one(id)}/statements`, { method: 'POST', data });
}

/** Under `purchase:read` and `budget:read`: asked only when the contract came with its amount. */
export function fetchAmendments(id: string): Promise<ISubcontractAmendment[]> {
  return apiFetch<ISubcontractAmendment[]>(`${one(id)}/amendments`);
}

/** Every current supplier, for the picker — the endpoint called directly: a feature does not import another one. */
export async function fetchSupplierOptions(): Promise<ISupplier[]> {
  return (await apiFetch<Paginated<ISupplier>>('/suppliers?paginated=false')).items;
}
