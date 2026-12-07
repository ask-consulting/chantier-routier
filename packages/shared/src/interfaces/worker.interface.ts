/**
 * Transport representation of a worker — an **HR record**, not an account.
 *
 * The distinction is the whole point of this interface existing next to
 * `IUser`: a worker is somebody whose hours cost money, and most of them never
 * sign in (no smartphone on site). An account is somebody who signs in, and some
 * of those never set foot on a worksite. A site manager is both, and the two
 * records are linked by `app_users.worker_id`.
 *
 * Nothing here can authenticate: no email, no password, no role.
 */
export interface IWorker {
  id: string;
  organizationId: string;
  name: string;
  /** Trade or grade — `maçon`, `chef d'équipe`, `conducteur d'engin`. Free text. */
  qualification: string | null;
  /**
   * @deprecated Never sent any more: a rate is read with `payroll:read` from
   * `GET /payroll/rates` (`IWorkerRate`), its own route rather than a field
   * hidden by right (docs/20, docs/21). Kept one step for the web to compile,
   * removed once it reads the route.
   */
  hourlyRate?: number | null;
  /**
   * Still on the payroll.
   *
   * Deactivation is the normal way somebody leaves: it keeps the timesheets, and
   * therefore keeps the cost of every worksite they ever worked on true.
   */
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ICreateWorker {
  name: string;
  qualification?: string | null;
  /** Left out, still to be set. Needs `payroll:manage` (403 `form.errors.rateNeedsPayroll`). */
  hourlyRate?: number;
  active?: boolean;
}

/** Every field optional: the same payload deactivates, renames or re-rates. */
export interface IUpdateWorker {
  /**
   * The `updatedAt` of the copy the change was made on: changed by someone
   * else since, the change is refused (409 `form.errors.stale`) rather than
   * written over theirs. Optional while every client does not send it yet.
   */
  expectedUpdatedAt?: string;
  name?: string;
  qualification?: string | null;
  /** Needs `payroll:manage`, as at the creation. */
  hourlyRate?: number;
  active?: boolean;
}
