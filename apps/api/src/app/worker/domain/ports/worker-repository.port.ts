import { IRateChange, IWorkerRate } from '@chantia/shared';
import { SearchParams, SearchResult } from '@shared/domain/search.types';
import { Worker } from '../entities/worker.entity';

/**
 * Every method here is implicitly scoped to the caller's organization: the
 * Prisma layer injects the tenant filter (see docs/09-multi-tenant.md), so no
 * signature carries an `organizationId`. A row belonging to another tenant is
 * simply not found.
 *
 * **No `delete`.** `workers.deleted_at` exists precisely so nothing here ever
 * issues a real `DELETE` — see `schema.prisma`. Removing a worker is
 * `save(worker.deleted())`, the same write path as any other change; `search`
 * and `findById` are what keep a soft-deleted row from ever being seen again.
 */
export interface WorkerRepositoryPort {
  /** Excludes soft-deleted rows — `deleted_at is null` is not optional here. */
  search(params: SearchParams): Promise<SearchResult<Worker>>;
  /** Excludes soft-deleted rows too: a deleted worker must read as gone. */
  findById(id: string): Promise<Worker | null>;
  /**
   * Writes the worker. With `rateChange`, also writes a line of their rate
   * history, in the same transaction: a rate never changes without a trace.
   */
  save(worker: Worker, rateChange?: WorkerRateChange): Promise<Worker>;
  /** Every rate this worker has had — file, worksites, tasks — the latest first. */
  listRateHistory(workerId: string): Promise<IRateChange[]>;
  /** The current rate of every worker not deleted, active or not, by name. */
  listRates(): Promise<IWorkerRate[]>;
}

/** A change of the worker's own rate, to record with it. */
export interface WorkerRateChange {
  /** `null` for the first rate, when the worker is created. */
  previousRate: number | null;
  changedById: string | null;
}

export const WORKER_REPOSITORY_PORT = Symbol('WorkerRepositoryPort');
