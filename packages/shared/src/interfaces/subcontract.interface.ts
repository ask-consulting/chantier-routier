import { roundMinor } from '../money/money';

/**
 * Subcontracting (docs/35): work a worksite entrusts to a supplier, its
 * progress as stated, what is owed and paid. Money is withheld without
 * `budget:read` on the worksite — **built from a whitelist, never by taking
 * keys out** of the full answer (security, docs/35 §4): `subcontractView`.
 * No supplier's tax id, phone or address ever goes out, nor an account id.
 */
export const SUBCONTRACT_LABEL_MAX = 200;
export const SUBCONTRACT_REASON_MAX = 500;
/** A retention for warranty, in basis points: 0 to 100 %. 0 by default; no rate is ever proposed (docs/35 §7). */
export const SUBCONTRACT_RETENTION_MAX_BP = 10_000;
/** A contract's amount, in millimes, excluding tax: 1 to this — the same in the DTO and in the `CHECK`. */
export const SUBCONTRACT_AMOUNT_MAX = 1_000_000_000_000;
/** The screen flags a stated percent this many points away from the planning's progress, without correcting either. */
export const SUBCONTRACT_PROGRESS_GAP_POINTS = 20;

/** The last statement, as the list shows it: its percent is progress, not money — never withheld. */
export interface ISubcontractLastStatement {
  percent: number;
  on: string;
  /** From the directory at reading time; `null`: the account was deleted. */
  byLabel: string | null;
}

export interface ISubcontract {
  id: string;
  supplierId: string;
  /** Read at reading time. Never the supplier's tax id, phone or address. */
  supplierName: string;
  label: string;
  /** Lowest lines of the worksite's planning. */
  taskIds: string[];
  lastStatement: ISubcontractLastStatement | null;
  /** For a `PATCH`: another change in between gives 409 `form.errors.stale`. */
  version: number;
  /** The money below: present only with `budget:read` on this worksite. */
  amount?: number;
  retentionRateBp?: number;
  /** The last statement's amount: the work done, as stated. */
  certified?: number;
  retention?: number;
  paid?: number;
  /** May be negative: paid ahead — its sign is money too, withheld with it. */
  due?: number;
}

export interface ISubcontractStatement {
  id: string;
  /** 0 to 100, cumulative. */
  percent: number;
  on: string;
  reason: string | null;
  byLabel: string | null;
  /** Fixed when stated; present only with `budget:read`. */
  amount?: number;
}

/** `GET /subcontracts/:id/amendments`, under `purchase:read` and `budget:read`: all money. */
export interface ISubcontractAmendment {
  id: string;
  previousAmount: number;
  amount: number;
  reason: string;
  at: string;
  byLabel: string | null;
}

/** `POST /worksites/:worksiteId/subcontracts`, under `purchase:order`. Idempotent by `requestId`. */
export interface ICreateSubcontract {
  requestId: string;
  supplierId: string;
  label: string;
  amount: number;
  retentionRateBp: number;
  taskIds: string[];
}

/**
 * The answer to a creation keyed by `requestId` — a contract (201 `{ id }`)
 * or a statement. `replayed`: the same `requestId` sent again by the same
 * author on the same worksite — and, for a statement, on the same contract
 * (`subcontractId`) — **with the same content**: what was kept the first time,
 * given back (200 rather than 201), never a second one, even if the contract
 * was amended since. Any other case, an amount corrected before sending again
 * included: 409 `requestIdTaken`, field `requestId`, with no id — nothing of
 * the second sending is recorded. The label counts trimmed, the lines in any
 * order. The key is looked up after authentication and the
 * route's permission (`purchase:order` on the worksite; for a statement,
 * `purchase:order` on the contract's worksite — a contract out of reach, of
 * another worksite or another company, gives 404), and before every business rule
 * (supplier, amounts, percent, `basedOn`). `request_id` is unique per
 * organization in each table — contracts and statements are namespaces apart.
 */
export interface ISubcontractCreated {
  id: string;
  replayed: boolean;
}

/** `PATCH /subcontracts/:id`. `amount` needs `amendmentReason`, and `budget:read` — 403 before any comparison without it. Never `null` on `amount` nor `taskIds`. */
export interface IUpdateSubcontract {
  version: number;
  amount?: number;
  amendmentReason?: string;
  label?: string;
  taskIds?: string[];
}

/** `POST /subcontracts/:id/statements`, under `purchase:order`. `basedOn`: the last statement read, `null` for the first. */
export interface ICreateSubcontractStatement {
  requestId: string;
  basedOn: string | null;
  percent: number;
  on: string;
  /** Required when the percent goes down. */
  reason?: string | null;
}

/** The refusals of docs/35 §5. None is kept in a column. */
export const SUBCONTRACT_ERRORS = {
  invalid: 'form.errors.invalid',
  /** 404 at the creation: the supplier deleted, or another company's. */
  supplierUnknown: 'subcontracts.errors.supplierUnknown',
  /** 409: a covered line has lines below it. A line of another worksite or company: 404, as an unknown one. */
  taskNotLeaf: 'subcontracts.errors.taskNotLeaf',
  /** 400: outside 0 to 100. */
  percentRange: 'subcontracts.errors.percentRange',
  /** 400: lower than the last statement, without a reason. */
  percentDownNeedsReason: 'subcontracts.errors.percentDownNeedsReason',
  /** 409: another statement in between (`basedOn`). */
  statementChanged: 'subcontracts.errors.statementChanged',
  /** 400: the amount changed without a reason. */
  amendmentNeedsReason: 'subcontracts.errors.amendmentNeedsReason',
  /** 409: an amendment below the certified amount — answered only with `budget:read`: without it, 403 comes first, never an oracle. */
  amountBelowCertified: 'subcontracts.errors.amountBelowCertified',
  /** 400: outside 1 to `SUBCONTRACT_AMOUNT_MAX`. */
  amountRange: 'subcontracts.errors.amountRange',
  /** 409: deleting a contract with a statement, an amendment or a payment. */
  subcontractInUse: 'subcontracts.errors.subcontractInUse',
  /** 400: an expense linked to a contract whose type is not `subcontracting` — refused before writing. */
  expenseSubcontractMismatch: 'subcontracts.errors.expenseSubcontractMismatch',
  /** 409, field `requestId`: the key is another author's, another worksite's, another content's, or for a statement another contract's — no id given (`ISubcontractCreated`). */
  requestIdTaken: 'subcontracts.errors.requestIdTaken',
  worksiteCompleted: 'form.errors.worksiteCompleted',
  stale: 'form.errors.stale',
} as const;

export type SubcontractErrorCode = (typeof SUBCONTRACT_ERRORS)[keyof typeof SUBCONTRACT_ERRORS];

export const isSubcontractAmount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= SUBCONTRACT_AMOUNT_MAX;
export const isSubcontractRetentionRate = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= SUBCONTRACT_RETENTION_MAX_BP;
export const isSubcontractPercent = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100;

/** What a statement is worth, worked out once and fixed on it: an amendment later never rewrites it. */
export function statementAmount(contractAmount: number, percent: number): number {
  return roundMinor((contractAmount * percent) / 100);
}

/**
 * The retention on what is certified, rounded half up as `roundMinor` does —
 * in BigInt: up to 10^12 millimes × 10^4 basis points is 10^16, past 2^53,
 * where a `number` loses its last digits (999 999 999 999 × 9 999 would end
 * in 0, not 1). The result is at most the certified amount: a safe integer.
 */
function retentionOf(certified: number, rateBp: number): number {
  if (!Number.isSafeInteger(certified) || certified < 0 || !isSubcontractRetentionRate(rateBp)) {
    throw new RangeError('subcontractBalance: certified must be a whole number of millimes, 0 or more, and the rate 0 to 10 000 basis points');
  }
  const scale = BigInt(SUBCONTRACT_RETENTION_MAX_BP);
  return Number((BigInt(certified) * BigInt(rateBp) * 2n + scale) / (2n * scale));
}

export interface SubcontractBalance {
  certified: number;
  retention: number;
  paid: number;
  /** certified − retention − paid; negative: paid ahead, never rounded to 0. */
  due: number;
  /** What is still to come: amount − certified. */
  toCommit: number;
  /** Paid beyond what is certified less the retention — work paid that is not stated. */
  overpaid: boolean;
}

/**
 * A contract's money (docs/35 §3.4). `certified`: the last statement's amount,
 * 0 without one. `paid`: the linked expenses not cancelled, summed by the API.
 */
export function subcontractBalance(contract: { amount: number; retentionRateBp: number }, certified: number, paid: number): SubcontractBalance {
  const retention = retentionOf(certified, contract.retentionRateBp);
  const due = certified - retention - paid;
  return { certified, retention, paid, due, toCommit: contract.amount - certified, overpaid: due < 0 };
}

/** The keys of `ISubcontract` that are not money: the only ones sent without `budget:read`. */
export const SUBCONTRACT_FIELDS_WITHOUT_BUDGET = ['id', 'supplierId', 'supplierName', 'label', 'taskIds', 'lastStatement', 'version'] as const satisfies readonly (keyof ISubcontract)[];
export const SUBCONTRACT_STATEMENT_FIELDS_WITHOUT_BUDGET = ['id', 'percent', 'on', 'reason', 'byLabel'] as const satisfies readonly (keyof ISubcontractStatement)[];

/** What the API sends of a contract: with `budget:read`, all; without it, a new object built from the whitelist — a key added later stays out until listed. */
export function subcontractView(full: Required<ISubcontract>, seesMoney: boolean): ISubcontract {
  if (seesMoney) {
    return { ...full, taskIds: [...full.taskIds] };
  }
  const view = {} as Record<string, unknown>;
  for (const key of SUBCONTRACT_FIELDS_WITHOUT_BUDGET) {
    if (key === 'lastStatement') {
      view[key] = full.lastStatement ? { percent: full.lastStatement.percent, on: full.lastStatement.on, byLabel: full.lastStatement.byLabel } : null;
    } else if (key === 'taskIds') {
      view[key] = [...full.taskIds];
    } else {
      view[key] = full[key];
    }
  }
  return view as unknown as ISubcontract;
}

/** A statement as the API sends it: its amount only with `budget:read`. */
export function subcontractStatementView(full: Required<ISubcontractStatement>, seesMoney: boolean): ISubcontractStatement {
  if (seesMoney) {
    return { ...full };
  }
  const view = {} as Record<string, unknown>;
  for (const key of SUBCONTRACT_STATEMENT_FIELDS_WITHOUT_BUDGET) {
    view[key] = full[key];
  }
  return view as unknown as ISubcontractStatement;
}
