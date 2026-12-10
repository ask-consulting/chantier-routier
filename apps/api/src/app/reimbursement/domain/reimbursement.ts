import { IReimbursement, REIMBURSEMENT_ERRORS, ReimbursementVia } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** An own-pocket expense not cancelled: owed to its author — or to no one known when there is none. */
export interface OwnPocketExpense {
  id: string;
  userId: string | null;
  spentOn: string;
  label: string | null;
  amount: number;
  worksiteName: string;
}

/** The order expenses are paid back in: the oldest first, and of one day, by id — one rule for the balance and for the person's own list. */
const paybackOrder = (expenses: readonly OwnPocketExpense[]): OwnPocketExpense[] =>
  [...expenses].sort((a, b) => a.spentOn.localeCompare(b.spentOn) || a.id.localeCompare(b.id));

/** In payback order, where the expenses not paid back yet start — the one paid back in part included. */
function unpaidFrom(ordered: readonly OwnPocketExpense[], reimbursedTotal: number): number {
  let covered = reimbursedTotal;
  for (const [index, expense] of ordered.entries()) {
    if (covered < expense.amount) {
      return index;
    }
    covered -= expense.amount;
  }
  return ordered.length;
}

/** What a person advanced, what was paid back, and since when something is owed — the oldest paid back first. */
export function balanceOf(expenses: readonly OwnPocketExpense[], reimbursedTotal: number) {
  const ownPocketTotal = expenses.reduce((total, expense) => total + expense.amount, 0);
  const ordered = paybackOrder(expenses);
  const since = ordered[unpaidFrom(ordered, reimbursedTotal)]?.spentOn ?? null;
  return { ownPocketTotal, reimbursedTotal, owed: ownPocketTotal - reimbursedTotal, since };
}

/** The day `days` before `day`, both `YYYY-MM-DD`. */
const daysBefore = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

/**
 * My own expenses as I read them (`MY_REIMBURSEMENTS_LIMITS`): every one not
 * paid back yet, then those paid back of the last days — the unpaid kept
 * first when the list is cut — shown oldest first.
 */
export function myExpenses(
  expenses: readonly OwnPocketExpense[],
  reimbursedTotal: number,
  today: string,
  limits: { expensesDays: number; expensesMax: number },
): { expenses: OwnPocketExpense[]; truncated: boolean } {
  const ordered = paybackOrder(expenses);
  const from = unpaidFrom(ordered, reimbursedTotal);
  const recent = daysBefore(today, limits.expensesDays);
  const paidRecently = ordered.slice(0, from).filter((expense) => expense.spentOn >= recent);
  // The latest of those paid back stay when the list is cut, never the oldest.
  const wanted = [...ordered.slice(from), ...paidRecently.reverse()];
  return { expenses: paybackOrder(wanted.slice(0, limits.expensesMax)), truncated: wanted.length > limits.expensesMax };
}

/** What a paying back asks, as compared for a key sent again. */
export interface AskedReimbursement {
  userId: string;
  amount: number;
  paidOn: string;
  via: ReimbursementVia;
}

export const sameAsked = (found: IReimbursement, asked: AskedReimbursement): boolean =>
  found.userId === asked.userId && found.amount === asked.amount && found.paidOn === asked.paidOn && found.via === asked.via;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isCalendarDay = (value: string): boolean =>
  DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

class ReimbursementException extends DomainException {
  constructor(
    readonly kind: DomainErrorKind,
    field: string,
    code: string,
    message: string,
  ) {
    super(message, [{ field, code, message }]);
  }
}

/** 400 — on `userId`, one answer whether the person is unknown, another company's, or never owed anything. */
export const invalid = (field: string, message: string) => new ReimbursementException('invalid-input', field, REIMBURSEMENT_ERRORS.invalid, message);
export const paidOnInFuture = () =>
  new ReimbursementException('invalid-input', 'paidOn', REIMBURSEMENT_ERRORS.paidOnInFuture, 'paidOn is after today on the site’s clock');
export const notAWorker = () =>
  new ReimbursementException('invalid-input', 'via', REIMBURSEMENT_ERRORS.notAWorker, 'Through the pay only for an account linked to a worker');
export const overOwed = () => new ReimbursementException('conflict', 'amount', REIMBURSEMENT_ERRORS.overOwed, 'More than is owed now');
export const monthClosed = () =>
  new ReimbursementException('conflict', 'paidOn', REIMBURSEMENT_ERRORS.monthClosed, 'Through the pay of a month closed already');
export const alreadyCancelled = () =>
  new ReimbursementException('conflict', 'cancelledAt', REIMBURSEMENT_ERRORS.alreadyCancelled, 'This paying back is already cancelled');
export const clientIdTaken = () =>
  new ReimbursementException('conflict', 'clientId', REIMBURSEMENT_ERRORS.clientIdTaken, 'This key already names another paying back');
