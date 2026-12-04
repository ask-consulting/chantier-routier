/**
 * What identity may ask about the company's workers — and only that: an
 * account linked to a worker must be linked to one of the caller's company.
 * Declared here, by its consumer; the worker module provides it, so identity
 * never imports a business module.
 */
export const WORKER_LOOKUP = Symbol('WorkerLookup');

export interface WorkerLookup {
  /** A worker of the caller's company, not deleted. Another company's id reads as unknown. */
  isCompanyWorker(workerId: string): Promise<boolean>;
}
