import type { ReimbursementVia } from './reimbursement.interface';

/**
 * What the company owes me, read by the person themself (docs/21 §3): their
 * own expenses paid from their pocket, what was paid back, and the advances
 * on their pay. Their own data only — no permission more than being signed
 * in. Never a 404: nothing owed, ever, answers with zeros and empty lists.
 *
 * Read online only on the phone: no amount read is kept there.
 *
 * Route: `GET /me/reimbursements` → `IMyReimbursements`.
 *
 * Amounts in millimes, whole.
 */

/** The lists' bounds, applied by the API: a person's history never comes whole. */
export const MY_REIMBURSEMENTS_LIMITS = {
  /** Expenses: every one not paid back yet, else those of the last 90 days on Tunis time… */
  expensesDays: 90,
  /** …at most 200, the oldest not paid back first — `expensesTruncated` says when more were left out. */
  expensesMax: 200,
  /** Paybacks: the 50 latest, cancelled ones included. */
  reimbursementsMax: 50,
} as const;

/** One of my expenses paid from my pocket, not cancelled. */
export interface IMyOwnPocketExpense {
  id: string;
  /** `YYYY-MM-DD`. */
  spentOn: string;
  label: string | null;
  amount: number;
  worksiteName: string;
}

/**
 * A payback to me. Who entered it, and why it was cancelled, are the
 * company's inside: never sent here.
 */
export interface IMyReimbursement {
  id: string;
  amount: number;
  /** `YYYY-MM-DD`. */
  paidOn: string;
  via: ReimbursementVia;
  cancelled: boolean;
}

/** An advance on my pay of the month still open. */
export interface IMyPayAdvance {
  /** `YYYY-MM-DD`. */
  date: string;
  amount: number;
  worksiteName: string;
}

export interface IMyReimbursements {
  /** As `IReimbursementBalance`: all my own-pocket expenses not cancelled, whatever the lists show. */
  ownPocketTotal: number;
  /** Paid back, not cancelled. */
  reimbursedTotal: number;
  /** `ownPocketTotal − reimbursedTotal`: below zero when an expense was cancelled after it was paid back. */
  owed: number;
  /** `YYYY-MM-DD`: my oldest expense not paid back yet; null when nothing is owed. */
  since: string | null;
  /** Within `MY_REIMBURSEMENTS_LIMITS`, oldest first. */
  expenses: IMyOwnPocketExpense[];
  /** True when expenses within the bounds were left out past `expensesMax`. */
  expensesTruncated: boolean;
  /** The `reimbursementsMax` latest, latest first. */
  reimbursements: IMyReimbursement[];
  /** The month still open's advances, oldest first; null when my account is linked to no worker. */
  advances: IMyPayAdvance[] | null;
}
