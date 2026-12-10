import type { PayBasis } from '../enums/plan.enums';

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
   * How they are paid, on their file (docs/21): by the hour, the day or the
   * month. Sent, as their rate, with `payroll:read` only — else left out.
   * Optional until the API sends it.
   */
  payBasis?: PayBasis;
  /**
   * In millimes: by the hour, by the day — or, by the month, the monthly
   * salary. `null` while still to be set. With `payroll:read` only.
   */
  rate?: number | null;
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
  /**
   * Left out, still to be set. Needs `payroll:manage` (403 `form.errors.rateNeedsPayroll`).
   * @deprecated Replaced by `pay` (docs/21): kept while every client does not send it.
   */
  hourlyRate?: number;
  /** The way and the amount of paying, from the start. Needs `payroll:manage`, as `hourlyRate`. */
  pay?: Omit<IChangeWorkerPay, 'effectiveFrom' | 'reason'>;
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
  /**
   * Needs `payroll:manage`, as at the creation.
   * @deprecated Replaced by `pay` (docs/21): kept while every client does not send it.
   */
  hourlyRate?: number;
  /** A new way or amount of paying, under `payroll:manage`: kept in the history of rates (`IRateChange`, scope `worker`). */
  pay?: IChangeWorkerPay;
  active?: boolean;
}

/**
 * The way and the amount of paying on a worker's file (docs/21), as a change
 * of rate: from a date, with its reason. Refused as `workerPayProblem` says,
 * the same on the screen: with `hourlyRate` (400 `payAndHourlyRate`), a rate
 * out of bounds, a date past, a change with no reason. A worker paid by the
 * month may not be paid otherwise on an attachment or an assignment: 400
 * `payroll.errors.monthlyWorkerMode`, field `payMode`.
 */
export interface IChangeWorkerPay {
  payBasis: PayBasis;
  /** Whole millimes, above 0, at most `PAYROLL_AMOUNT_MAX`; by the month, the monthly salary. */
  rate: number;
  /** `YYYY-MM-DD`, the site's today (`siteToday`) or later; today by default. */
  effectiveFrom?: string;
  /** Required for a change, not at the creation. A `PlainText`, at most `PAYROLL_REASON_MAX`. */
  reason?: string;
}
