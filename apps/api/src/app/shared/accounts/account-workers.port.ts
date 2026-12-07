/**
 * Which worker an account is linked to (`app_users.worker_id`), asked of
 * identity — the pay pays a person back only through their worker (docs/21,
 * step E).
 */
export const ACCOUNT_WORKERS = Symbol('AccountWorkers');

export interface AccountWorkers {
  /** Of these account ids, those of the caller's company linked to a worker — active or not: a person gone stays theirs. */
  linkedWorkers(accountIds: readonly string[]): Promise<{ id: string; workerId: string }[]>;
}
