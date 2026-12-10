import type { DaoSourceUnit } from './dao-import.interface';
/**
 * A worksite's market sheet (docs/28, screen 1): the clauses of the contract
 * the worksite was won with — at most one per worksite, all nullable but its
 * label. Two reads, as the schedule's (docs/20): the facts under
 * `contract:read`, the amounts apart under `budget:read`. Never one sheet
 * masked by role.
 *
 * - `GET /worksites/:worksiteId/contract` (`contract:read`): the facts,
 *   `IWorksiteContract`, or `null` while the worksite has none — the state
 *   every worksite starts in, not an error: a 404 is always the worksite out
 *   of reach.
 * - `PUT /worksites/:worksiteId/contract` (`contract:manage`): creates the
 *   sheet (201, without `expectedUpdatedAt`) or replaces its facts (200, with
 *   it), never its amount. Without `expectedUpdatedAt` on a worksite that has a
 *   sheet: 409 `form.errors.stale` — two people creating it at once never
 *   write over each other. A rate changes
 *   amounts the author may not see: a rate is a fact, not an amount.
 * - `GET /worksites/:worksiteId/contract/amounts` (`contract:read` and
 *   `budget:read`): `IWorksiteContractAmounts`, or `null` without a sheet.
 * - `PUT /worksites/:worksiteId/contract/amounts` (`contract:manage` and
 *   `budget:read`): the amount excluding tax. No sheet yet: 409
 *   `worksiteContract.errors.none`.
 *
 * Both writes: 409 `form.errors.stale` when `expectedUpdatedAt` is no longer
 * the date of what they change — each its own, the facts' `updatedAt` or the
 * amounts' — so that neither refuses the other; 409 `form.errors.worksiteCompleted` on a completed worksite. A
 * field refused: 400 with the field's exact name (`label`, `vatPermille`…) as
 * `field`.
 * Rates are in thousandths (`50` is 5 %), amounts in millimes: whole numbers.
 */
export interface IWorksiteContract {
  worksiteId: string;
  /** The contract's title: 1 to `WORKSITE_CONTRACT_LIMITS.label` characters. */
  label: string;
  /** « AO 03/2027 ». */
  tenderNumber: string | null;
  /** « Lot 2 ». */
  lot: string | null;
  /** The time to complete, in days from the order to start. */
  durationDays: number | null;
  /** The order to start (`YYYY-MM-DD`): null until it is given. */
  orderToStartDate: string | null;
  /**
   * The last day of the time to complete: the order to start counts as its
   * first day — from 2027-01-01, 30 days end on 2027-01-30 (provisional, for
   * the PO to confirm). Null without both.
   */
  contractualEndDate: string | null;
  /** In thousandths: `190` is 19 %. */
  vatPermille: number | null;
  /** The retention money, in thousandths. */
  retentionPermille: number | null;
  /** The final performance bond, in thousandths. */
  performanceBondPermille: number | null;
  /** The penalty for a day late, as a fraction of the amount: `2000` is 1/2000. */
  penaltyPerDayDivisor: number | null;
  /** The penalties' cap, in thousandths of the amount. */
  penaltyCapPermille: number | null;
  /** The warranty period, in months, until final acceptance. */
  warrantyMonths: number | null;
  /** Prices revisable (`true`) or firm (`false`): a yes or no; the formula is not kept yet. */
  priceRevision: boolean | null;
  /**
   * Where each fact was read in the tender file, when it was (docs/28, step
   * 6): a field changed by hand loses its source. Never `amountExclTax`'s here.
   * Empty until the tender file is read.
   */
  sources: Partial<Record<WorksiteContractFactField, IWorksiteContractSource>>;
  /**
   * The facts' last change — never the amount's, which has its own: sent back
   * as `expectedUpdatedAt` of `PUT …/contract`.
   */
  updatedAt: string;
}

/** Where a value was read: a file of the worksite and its page, from 1 to `WORKSITE_CONTRACT_LIMITS.sourcePage`. */
export interface IWorksiteContractSource {
  fileId: string;
  page: number;
  /**
   * What `page` counts, by the file's type (`daoSourceUnit`): a PDF's page, or
   * a Word document's part — never « page 12 » for a .docx. Never `none`: a
   * value read in the Excel is kept without a source.
   */
  unit: Exclude<DaoSourceUnit, 'none'>;
}

/** The sheet's fields a source may name: its facts, then its amount. */
export const WORKSITE_CONTRACT_FIELDS = [
  'label',
  'tenderNumber',
  'lot',
  'durationDays',
  'orderToStartDate',
  'vatPermille',
  'retentionPermille',
  'performanceBondPermille',
  'penaltyPerDayDivisor',
  'penaltyCapPermille',
  'warrantyMonths',
  'priceRevision',
  'amountExclTax',
] as const;
export type WorksiteContractField = (typeof WORKSITE_CONTRACT_FIELDS)[number];
export type WorksiteContractFactField = Exclude<WorksiteContractField, 'amountExclTax'>;

/**
 * The amounts, in millimes, under `budget:read`. Only `amountExclTax` is
 * kept: the others are worked out from it and the rates by
 * `worksiteContractAmountsOf`, null when a figure they need is.
 */
export interface IWorksiteContractAmounts {
  amountExclTax: number | null;
  vat: number | null;
  amountInclTax: number | null;
  performanceBond: number | null;
  retention: number | null;
  penaltyPerDay: number | null;
  penaltyCap: number | null;
  /** Where the amount was read, when it was. */
  source: IWorksiteContractSource | null;
  /** The amount's last change — never the facts': sent back as `expectedUpdatedAt` of `PUT …/contract/amounts`. */
  updatedAt: string;
}

/**
 * `PUT …/contract`: every fact, each time — `null` clears one, one left out
 * is refused (400), so that a client older than a new fact never clears it
 * unknowingly.
 */
export interface IPutWorksiteContract {
  /** Absent to create the sheet; the sheet's `updatedAt` to change it. */
  expectedUpdatedAt?: string;
  label: string;
  tenderNumber: string | null;
  lot: string | null;
  durationDays: number | null;
  orderToStartDate: string | null;
  vatPermille: number | null;
  retentionPermille: number | null;
  performanceBondPermille: number | null;
  penaltyPerDayDivisor: number | null;
  penaltyCapPermille: number | null;
  warrantyMonths: number | null;
  priceRevision: boolean | null;
}

/** `PUT …/contract/amounts`. */
export interface IPutWorksiteContractAmounts {
  expectedUpdatedAt: string;
  amountExclTax: number | null;
}

/**
 * The bounds of a sheet, the same on the web before sending: whole numbers,
 * from `…Min` to the bound; texts from 1 character to theirs.
 */
export const WORKSITE_CONTRACT_LIMITS = {
  label: 500,
  tenderNumber: 100,
  lot: 100,
  durationDaysMin: 1,
  durationDays: 3650,
  /** Every rate in thousandths. */
  permilleMin: 0,
  permille: 1000,
  penaltyPerDayDivisorMin: 1,
  penaltyPerDayDivisor: 100_000,
  warrantyMonthsMin: 0,
  warrantyMonths: 120,
  amountExclTaxMin: 0,
  /** A source's page, from 1. */
  sourcePage: 10_000,
  /** One billion dinars, in millimes: × 1000 stays exact in a bigint, and the result under 2^53. */
  amountExclTax: 1_000_000_000_000,
} as const;

export const WORKSITE_CONTRACT_ERRORS = {
  /** 409 on `PUT …/amounts`: the worksite has no market sheet yet. */
  none: 'worksiteContract.errors.none',
} as const;
