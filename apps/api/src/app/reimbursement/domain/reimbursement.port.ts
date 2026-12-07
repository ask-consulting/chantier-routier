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
  /** Under the same lock. */
  cancel(id: string, organizationId: string, by: { id: string; label: string }, reason: string, at: Date): Promise<Cancelled>;
}
