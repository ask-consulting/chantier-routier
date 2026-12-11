import { PayBasis } from '@chantia/shared';

/** The way and the amount of paying on the file (docs/21), in millimes. */
export interface WorkerPay {
  payBasis: PayBasis;
  rate: number;
}

/**
 * Worker aggregate root — the HR side of a person, never the login side.
 *
 * A worker has an hourly rate and timesheets; an account has an email and a
 * role. Most workers have no account (no smartphone on site), some accounts
 * belong to office staff with no worker record, and a site manager is both —
 * linked by `app_users.worker_id`, deliberately a soft reference so the identity
 * context stays extractable (see `schema.prisma`).
 *
 * Nothing here can authenticate, and nothing here should ever be able to.
 */
export class Worker {
  constructor(
    public readonly id: string,
    public readonly organizationId: string,
    public readonly name: string,
    public readonly qualification: string | null,
    /**
     * Cost of one hour of this person's time. Feeds every labour cost.
     * `null` while it is still to be set: their days cost nothing until then.
     */
    public readonly hourlyRate: number | null,
    /**
     * Still on the payroll — reversible, voluntary, set by hand (on leave,
     * seasonal work). Distinct from `deletedAt`: this one the admin *chooses*
     * and can undo; `deletedAt` is neither.
     */
    public readonly active: boolean,
    /**
     * When this worker was removed, or `null` while current.
     *
     * Set instead of an actual row delete: `timesheets.worker_id` cascades, so
     * a real `DELETE` would erase the hours with it — silently rewriting the
     * labour cost of every worksite this person appeared on. The row survives
     * on purpose; only the repository's reads know to filter it out.
     */
    public readonly deletedAt: Date | null = null,
    public readonly createdAt?: Date,
    public readonly updatedAt?: Date,
    /**
     * How they are paid, and how much (docs/21): by the hour, the day, or the
     * monthly salary. `null` while still to be set. `hourlyRate` follows it
     * one version: the rate when by the hour, `null` otherwise.
     */
    public readonly pay: WorkerPay | null = null,
  ) {}

  static create(props: {
    id: string;
    organizationId: string;
    name: string;
    qualification?: string | null;
    hourlyRate?: number | null;
    pay?: WorkerPay | null;
    active?: boolean;
    deletedAt?: Date | null;
    createdAt?: Date;
    updatedAt?: Date;
  }): Worker {
    const pay = payOf(props.pay ?? null, props.hourlyRate ?? null);
    return new Worker(
      props.id,
      props.organizationId,
      props.name,
      props.qualification ?? null,
      hourlyRateOf(pay),
      props.active ?? true,
      props.deletedAt ?? null,
      props.createdAt,
      props.updatedAt,
      pay,
    );
  }

  isDeleted(): boolean {
    return this.deletedAt !== null;
  }

  /**
   * A changed copy.
   *
   * `undefined` means "leave it", `null` means "clear it" — which is why
   * `qualification` is the only field where the two differ, and why the check is
   * on `undefined` rather than falsy: a rate of `0` and an empty name are wrong,
   * but they are the *validator's* problem, not a reason to silently ignore the
   * change here.
   */
  with(changes: {
    name?: string;
    qualification?: string | null;
    hourlyRate?: number | null;
    pay?: WorkerPay;
    active?: boolean;
  }): Worker {
    // No rate, or a null one: the pay unchanged — never taken off the file here.
    const pay = changes.pay ?? (changes.hourlyRate === undefined || changes.hourlyRate === null ? this.pay : payOf(null, changes.hourlyRate));
    return new Worker(
      this.id,
      this.organizationId,
      changes.name ?? this.name,
      changes.qualification === undefined ? this.qualification : changes.qualification,
      hourlyRateOf(pay),
      changes.active ?? this.active,
      this.deletedAt,
      this.createdAt,
      this.updatedAt,
      pay,
    );
  }

  /**
   * Marks this worker removed, without discarding it.
   *
   * The only state change `DELETE /workers/:id` ever makes — there is no path
   * in this module that issues a real `DELETE` statement.
   */
  deleted(at: Date = new Date()): Worker {
    return new Worker(
      this.id,
      this.organizationId,
      this.name,
      this.qualification,
      this.hourlyRate,
      this.active,
      at,
      this.createdAt,
      this.updatedAt,
      this.pay,
    );
  }
}

/** The pay given, or the one an hourly rate alone stands for (an old client, an old row). */
function payOf(pay: WorkerPay | null, hourlyRate: number | null): WorkerPay | null {
  return pay ?? (hourlyRate === null ? null : { payBasis: PayBasis.HOUR, rate: hourlyRate });
}

/** What `hourly_rate` keeps one version: the rate by the hour, nothing else. */
function hourlyRateOf(pay: WorkerPay | null): number | null {
  return pay?.payBasis === PayBasis.HOUR ? pay.rate : null;
}
