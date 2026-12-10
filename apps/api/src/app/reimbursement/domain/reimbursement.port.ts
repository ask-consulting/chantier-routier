import type { IReimbursement } from '@chantia/shared';
import type { AskedReimbursement, OwnPocketExpense } from './reimbursement';

export const REIMBURSEMENT_PORT = Symbol('ReimbursementPort');

export type Recorded = { reimbursement: IReimbursement; replayed: boolean } | 'overOwed' | 'monthClosed' | 'clientIdTaken';
export type Cancelled = IReimbursement | 'unknown' | 'alreadyCancelled' | 'monthClosed';

export interface ReimbursementPort {
  /** Own-pocket expenses not cancelled — one person's, or everyone's (and those of no one known). */
  ownPocket(userId?: string): Promise<OwnPocketExpense[]>;
  /** Everyone who ever entered an own-pocket expense, cancelled or not, with the last name it was entered under. */
  people(userId?: string): Promise<{ userId: string; label: string }[]>;
  /** Every paying back, cancelled ones included, latest first. */
  reimbursements(userId?: string): Promise<IReimbursement[]>;
  /**
   * Under the company's payroll lock — the closing's: the key replayed or
   * refused, the month of a paying back through the pay still open, what is
   * owed read then. Two at once never pay back more than is owed together.
   */
  record(
    asked: AskedReimbursement & { organizationId: string; workerId: string | null; clientId: string; by: { id: string; label: string } },
  ): Promise<Recorded>;
  /**
   * One person's own, read for them: their own-pocket expenses not cancelled
   * (all of them — the balance is worked out on all), what was paid back to
   * them not cancelled in all, and their latest paybacks, cancelled included.
   */
  mine(userId: string, latest: number): Promise<{ expenses: OwnPocketExpense[]; reimbursedTotal: number; latest: IReimbursement[] }>;
  /** A worker's advances in a month, oldest first, at most `max`; none once that month's pay is closed. */
  monthAdvances(workerId: string, month: string, max: number): Promise<{ date: string; amount: number; worksiteName: string }[]>;
  /** Under the same lock. */
  cancel(id: string, organizationId: string, by: { id: string; label: string }, reason: string, at: Date): Promise<Cancelled>;
}
