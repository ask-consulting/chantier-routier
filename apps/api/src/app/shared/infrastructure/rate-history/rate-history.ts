import { Prisma } from '@prisma/client';
import { DatedRate, IRateChange, isoDay, isPayrollAmount, PayBasis, PayMode, RateChangeScope, siteToday } from '@chantia/shared';

/**
 * The worker's rate history, read and written the same way by every module
 * that sets a rate: the worker's file, an attachment to a worksite, an
 * assignment to a task. Kept in one place so the three cannot drift into
 * writing it three ways.
 *
 * See `WorkerRateChange` in `schema.prisma`.
 */

export interface RateChangeRow {
  organizationId: string;
  workerId: string;
  scope: RateChangeScope;
  worksiteId?: string | null;
  taskId?: string | null;
  /** The `task_workers` or `worksite_workers` row. */
  assignmentId?: string | null;
  payMode: PayMode;
  /** `null` for the first rate. */
  previousRate: number | null;
  rate: number;
  /** `YYYY-MM-DD`. */
  effectiveFrom: string;
  reason?: string | null;
  changedById?: string | null;
}

/** A `YYYY-MM-DD` day as a `DATE` column stores it: midnight UTC. */
export const asDate = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

/** Today, as the worksite's calendar counts it. */
export const today = (): string => siteToday(new Date());

export function rateChangeData(row: RateChangeRow): Prisma.WorkerRateChangeUncheckedCreateInput {
  return {
    organizationId: row.organizationId,
    workerId: row.workerId,
    scope: row.scope,
    worksiteId: row.worksiteId ?? null,
    taskId: row.taskId ?? null,
    assignmentId: row.assignmentId ?? null,
    payMode: row.payMode,
    previousRate: row.previousRate,
    rate: row.rate,
    effectiveFrom: asDate(row.effectiveFrom),
    reason: row.reason ?? null,
    changedById: row.changedById ?? null,
  };
}

/** The lines of a history, as `rateOn` reads them. */
export function toDatedRates(
  rows: readonly { payMode: string; rate: bigint; effectiveFrom: Date }[],
): DatedRate[] {
  return rows.map((row) => ({
    payMode: row.payMode as PayMode,
    rate: Number(row.rate),
    effectiveFrom: isoDay(row.effectiveFrom),
  }));
}

/** What a history line looks like on the worker's file. */
export function toRateChange(row: {
  id: string;
  workerId: string;
  scope: string;
  worksiteId: string | null;
  taskId: string | null;
  payMode: string;
  previousRate: bigint | null;
  rate: bigint;
  effectiveFrom: Date;
  reason: string | null;
  changedById: string | null;
  createdAt: Date;
  worksite: { name: string } | null;
  task: { label: string } | null;
}): IRateChange {
  return {
    id: row.id,
    workerId: row.workerId,
    scope: row.scope as RateChangeScope,
    worksiteId: row.worksiteId,
    worksiteName: row.worksite?.name ?? null,
    taskId: row.taskId,
    taskLabel: row.task?.label ?? null,
    payMode: row.payMode as PayMode,
    previousRate: row.previousRate === null ? null : Number(row.previousRate),
    rate: Number(row.rate),
    effectiveFrom: isoDay(row.effectiveFrom),
    reason: row.reason,
    changedById: row.changedById,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The file's pay as a line of its history gives it: the way and the amount. */
export interface FilePay {
  payBasis: PayBasis;
  rate: number;
}

/**
 * A rate a pay can hold: above 0, at most `PAYROLL_AMOUNT_MAX` — what
 * `ck_workers_rate` holds. `hourly_rate` never had a bound, and the history
 * copied it as it was: a rate outside is read as no rate (docs/21).
 */
export function isPayRate(rate: number): boolean {
  return isPayrollAmount(rate, { aboveZero: true });
}

/**
 * The file's pay, the same for every module that reads it: the history's due
 * today (`filePayInForce`), else the file's columns, else an old hourly rate
 * alone, by the hour — the first a pay can hold (`isPayRate`).
 */
export function payInForce(
  row: { payBasis: string | null; rate: bigint | null; hourlyRate: bigint | null },
  inForce?: FilePay,
): FilePay | null {
  const candidates: (FilePay | null)[] = [
    inForce ?? null,
    row.payBasis !== null && row.rate !== null ? { payBasis: row.payBasis as PayBasis, rate: Number(row.rate) } : null,
    row.hourlyRate === null ? null : { payBasis: PayBasis.HOUR, rate: Number(row.hourlyRate) },
  ];
  return candidates.find((pay): pay is FilePay => pay !== null && isPayRate(pay.rate)) ?? null;
}

/** What the history is read through: a tenant client or a transaction. */
interface RateChangeReader {
  workerRateChange: { findMany(args: Prisma.WorkerRateChangeFindManyArgs): Promise<unknown> };
}

/**
 * The file's pay in force today for each worker, when a line of its history
 * says so (docs/21): a change dated later is written to the history only, and
 * the file takes it on its day — read here, never by a job. A worker with no
 * line due keeps the file's columns. One query for the lot.
 */
export async function filePayInForce(prisma: RateChangeReader, workerIds: readonly string[], day: string = siteToday(new Date())): Promise<Map<string, FilePay>> {
  if (workerIds.length === 0) {
    return new Map();
  }
  const lines = (await prisma.workerRateChange.findMany({
    where: { workerId: { in: [...workerIds] }, scope: RateChangeScope.WORKER, effectiveFrom: { lte: asDate(day) } },
    orderBy: [{ workerId: 'asc' }, { effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    distinct: ['workerId'],
    select: { workerId: true, payMode: true, rate: true },
  })) as { workerId: string; payMode: PayMode; rate: bigint }[];
  // The last line due decides: one out of bounds is no pay from the history,
  // never an older line brought back in its place.
  return new Map(
    lines.filter((line) => isPayRate(Number(line.rate))).map((line) => [line.workerId, { payBasis: line.payMode as unknown as PayBasis, rate: Number(line.rate) }]),
  );
}
