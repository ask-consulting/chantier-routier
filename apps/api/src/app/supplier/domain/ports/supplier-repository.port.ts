import { SearchParams, SearchResult } from '@shared/domain/search.types';
import { Supplier } from '../entities/supplier.entity';

/**
 * Every method is implicitly scoped to the caller's organization through the
 * `suppliers` table — see docs/09-multi-tenant.md.
 *
 * **No `delete`**: removing a supplier is `save(supplier.deleted())`, like
 * clients. `search` and `findById` exclude soft-deleted rows.
 */
export interface SupplierRepositoryPort {
  search(params: SearchParams): Promise<SearchResult<Supplier>>;
  findById(id: string): Promise<Supplier | null>;
  /** @throws SupplierTaxIdTakenException when the tax id is another current supplier's. */
  save(supplier: Supplier): Promise<Supplier>;
}

export const SUPPLIER_REPOSITORY_PORT = Symbol('SupplierRepositoryPort');
