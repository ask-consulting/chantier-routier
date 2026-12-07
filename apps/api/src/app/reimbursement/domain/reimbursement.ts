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

/** What a person advanced, what was paid back, and since when something is owed — the oldest paid back first. */
export function balanceOf(expenses: readonly OwnPocketExpense[], reimbursedTotal: number) {
  const ownPocketTotal = expenses.reduce((total, expense) => total + expense.amount, 0);
  let covered = reimbursedTotal;
  let since: string | null = null;
  for (const expense of [...expenses].sort((a, b) => a.spentOn.localeCompare(b.spentOn) || a.id.localeCompare(b.id))) {
    if (covered < expense.amount) {
      since = expense.spentOn;
      break;
    }
    covered -= expense.amount;
  }
  return { ownPocketTotal, reimbursedTotal, owed: ownPocketTotal - reimbursedTotal, since };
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
