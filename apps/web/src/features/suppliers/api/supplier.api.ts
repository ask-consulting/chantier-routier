import type { ICreateSupplier, ISupplier, IUpdateSupplier } from '@chantia/shared';
import { apiFetch, createOnce, type Paginated } from '@/shared/api/http-client';

/** The supplier endpoints, and the only place they live. */

export interface SupplierListParams {
  page?: number;
  /** Free text over the name, the tax id and the phone — matched server-side. */
  search?: string;
  /** Every supplier in one page — what a picker needs. */
  paginated?: false;
}

export const supplierKeys = {
  all: ['suppliers'] as const,
  list: (params?: SupplierListParams) => [...supplierKeys.all, 'list', params ?? {}] as const,
};

export function fetchSuppliers(params?: SupplierListParams): Promise<Paginated<ISupplier>> {
  const query = new URLSearchParams();
  if (params?.page) {
    query.set('page', String(params.page));
  }
  if (params?.search?.trim()) {
    query.set('search', params.search.trim());
  }
  if (params?.paginated === false) {
    query.set('paginated', 'false');
  }
  const suffix = query.size > 0 ? `?${query}` : '';
  return apiFetch<Paginated<ISupplier>>(`/suppliers${suffix}`);
}

/** `null`: recorded, its answer lost. */
export function createSupplier(payload: ICreateSupplier, sendId?: string): Promise<ISupplier | null> {
  return createOnce<ISupplier>('/suppliers', payload, sendId);
}

export function updateSupplier(id: string, payload: IUpdateSupplier): Promise<ISupplier> {
  return apiFetch<ISupplier>(`/suppliers/${id}`, { method: 'PATCH', data: payload });
}

/** Never a real deletion — the API sets `deletedAt`. */
export function deleteSupplier(id: string): Promise<void> {
  return apiFetch<void>(`/suppliers/${id}`, { method: 'DELETE' });
}
