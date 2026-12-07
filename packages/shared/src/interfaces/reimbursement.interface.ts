/**
 * What the company owes the people who paid from their own pocket, and how it
 * pays them back (docs/21 §3, step E). Company-wide: read under
 * `payroll:read`, paid back under `payroll:manage` and `payroll:read`, both
 * on the whole company — never one worksite's view (a filtered one may come
 * after E).
 *
 * Who is owed: whoever entered the expense paid from their own pocket
 * (`paid_from: own_pocket`), not cancelled. Those entered before the author
 * was kept are owed to no one known: counted apart (`unattributed`).
 *
 * Amounts in millimes, whole.
 *
 * Routes:
 * - `GET  /reimbursements/balances`              → `IReimbursementBalances`
 * - `GET  /reimbursements/balances/:userId`      → `IReimbursementDetail`; 404 for no one owed anything, ever
 * - `POST /reimbursements` `IRecordReimbursement` → 201 `IReimbursement`; 200 with the same one when its
 *   `clientId` was recorded already with the same request
 * - `POST /reimbursements/:id/cancel` `ICancelReimbursement` → 200 `IReimbursement`
 */

/** How it was paid back: by hand (cash, a transfer — the till is not touched in E), or on the pay of `paidOn`'s month. */
export const REIMBURSEMENT_VIA = ['hand', 'payroll'] as const;

/** The earliest `paidOn` taken (400 `form.errors.invalid` on `paidOn` before it): a day mistyped by years is refused. */
export const REIMBURSEMENT_EARLIEST_DAY = '2020-01-01';
export type ReimbursementVia = (typeof REIMBURSEMENT_VIA)[number];

/** A person owed, or once owed: what they advanced, what was paid back, what is left. */
export interface IReimbursementBalance {
  userId: string;
  /** Their name now; the one the expenses were entered under when the account is gone. */
  name: string;
  /** Their worker, when the account is linked to one: then the pay may pay them back. */
  workerId: string | null;
  ownPocketTotal: number;
  /** Paid back, not cancelled. */
  reimbursedTotal: number;
  /** `ownPocketTotal − reimbursedTotal`: below zero when an expense was cancelled after it was paid back — shown, nothing done. */
  owed: number;
  /** `YYYY-MM-DD`: the oldest expense not paid back yet — the first ones are paid back first. Null when nothing is owed. */
  since: string | null;
}

export interface IReimbursementBalances {
  /** Everyone with an expense from their own pocket, owed or not, by name. */
  balances: IReimbursementBalance[];
  /** Own-pocket expenses not cancelled, from before their author was kept: owed to no one known. */
  unattributed: number;
}

/** A paying back: never changed — cancelled, with a reason, and entered again. */
export interface IReimbursement {
  id: string;
  userId: string;
  amount: number;
  /** `YYYY-MM-DD`, the day it was paid. */
  paidOn: string;
  via: ReimbursementVia;
  /** Who entered it, named as then. */
  byLabel: string;
  cancelledAt: string | null;
  cancelledByLabel: string | null;
  cancelReason: string | null;
}

/** A person's balance, with what makes it. */
export interface IReimbursementDetail extends IReimbursementBalance {
  /** Their own-pocket expenses not cancelled, oldest first. */
  expenses: { id: string; spentOn: string; label: string | null; amount: number; worksiteName?: string }[];
  /** Every paying back, cancelled ones included, latest first. */
  reimbursements: IReimbursement[];
}

export interface IRecordReimbursement {
  userId: string;
  /** Whole millimes, above zero, at most `EXPENSE_AMOUNT_MAX` — and at most what is owed: part of it may be paid. */
  amount: number;
  /** `YYYY-MM-DD`, from `REIMBURSEMENT_EARLIEST_DAY`, not after today on Tunis time. */
  paidOn: string;
  /**
   * `payroll`: added to the worker's pay of `paidOn`'s month, frozen when it
   * closes. Only for a person whose account is linked to a worker, and a
   * month still open.
   */
  via: ReimbursementVia;
  /** UUID chosen by the client: the same request again records nothing twice. */
  clientId: string;
}

export interface ICancelReimbursement {
  /** Required, at most `EXPENSE_REASON_MAX`. */
  reason: string;
}

/**
 * The codes the reimbursement routes answer with, in `errors[].code`. A
 * refusal of the body's shape itself (a type, a bound) comes as
 * `form.errors.<property>.<rule>`, on that property.
 */
export const REIMBURSEMENT_ERRORS = {
  /**
   * 400: a field is wrong (`field` names it). On `userId`, one answer for a
   * person unknown, of another company, or with no own-pocket expense: it
   * never says whether they exist.
   */
  invalid: 'form.errors.invalid',
  /** 400, field `paidOn`: after today on Tunis time. */
  paidOnInFuture: 'reimbursements.errors.paidOnInFuture',
  /** 400, field `via`: `payroll` for a person whose account is linked to no worker. */
  notAWorker: 'reimbursements.errors.notAWorker',
  /** 409, field `amount`: more than is owed now — another paying back came first: read the balance again. */
  overOwed: 'reimbursements.errors.overOwed',
  /** 409, field `paidOn`: through the pay of a month closed already — recorded or cancelled. */
  monthClosed: 'reimbursements.errors.monthClosed',
  /** 409: cancelled already. */
  alreadyCancelled: 'reimbursements.errors.alreadyCancelled',
  /**
   * 409, field `clientId`: this key already names another request — one that
   * was recorded (a refusal records nothing, so a key refused may be sent
   * again corrected). Do not enter it again: read the list.
   */
  clientIdTaken: 'reimbursements.errors.clientIdTaken',
} as const;
