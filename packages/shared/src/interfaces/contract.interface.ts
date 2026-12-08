import { ContractItemOrigin } from '../enums/contract.enums';
import type { IPkStretch } from '../contract/linear';

/**
 * One item of a worksite's contract schedule (bordereau des prix / détail
 * quantitatif) — « 3.2.1 Couche de base en grave concassée, m3, 42 000, 1 850 ».
 *
 * `unitPrice` and `contractValue` are money, in the currency's smallest unit:
 * absent for a caller without `budget:read` on the worksite.
 */
export interface IContractItem {
  id: string;
  worksiteId: string;
  /** As printed on the schedule — « 3.2.1 » — unique on the worksite. */
  number: string;
  label: string;
  /** As printed too: m3, m2, ml, t, u, ft, ens… */
  unit: string;
  unitPrice?: number;
  contractQuantity: number;
  /** contractQuantity × unitPrice, rounded once. */
  contractValue?: number;
  origin: ContractItemOrigin;
  position: number;
  /** How much of the item the planning's tasks share between them. */
  allocated: number;
  /** More is shared out than the contract holds: said, never refused. */
  overAllocated: boolean;
  /** Recorded so far, on every task. */
  done: number;
  /**
   * Its chapter (docs/28): `GET /worksites/:id/contract-sections` names them.
   * Always sent by the API, null without a chapter; optional in the type for
   * the clients and fixtures written before it (provisional: required once
   * the web groups the schedule by chapter).
   */
  sectionId?: string | null;
}

/**
 * A chapter of the schedule (docs/28, step 3): created by an import, read by
 * `GET /worksites/:worksiteId/contract-sections` (`contract:read`), in order.
 * Its number unique on the worksite when it has one.
 */
export interface IContractSection {
  id: string;
  number: string | null;
  label: string;
  position: number;
}

export interface ICreateContractItem {
  number: string;
  label: string;
  unit: string;
  /**
   * Set only with `budget:read` on the worksite. Left out, the item is stored
   * at 0 — a price still to enter, by whoever may see prices.
   */
  unitPrice?: number;
  contractQuantity: number;
}

export type IUpdateContractItem = Partial<ICreateContractItem>;

/** The share of an item given to one task of the planning. */
/**
 * The items a task covers, its shares — `GET /worksite-tasks/:id/contract-items`,
 * in the schedule's order (the items' position).
 */
export interface ITaskContractItem {
  id: string;
  taskId: string;
  contractItemId: string;
  number: string;
  label: string;
  unit: string;
  plannedQuantity: number;
  /** Where along the road this task is to do it, metres from the origin: both or neither. */
  plannedPkStartM: number | null;
  plannedPkEndM: number | null;
  /** What the crew does in a day, in the item's unit: with the planned quantity, the task's duration. */
  dailyRate: number | null;
  /** Recorded so far against this share. */
  done: number;
  /** Money, behind `budget:read` like the item's. */
  unitPrice?: number;
  plannedValue?: number;
  /**
   * The item's chapter (docs/28), as `GET …/contract-sections` gives it —
   * here so that a task's items group by chapter without a second call; no
   * price in it, whatever `budget:read`. `id` is the key to
   * group by (two chapters without a number may bear one label); `position`
   * orders the groups as the schedule does. Null when the item has none.
   * Always sent; optional in the type for the fixtures written before it,
   * provisional like `IContractItem.sectionId`.
   */
  section?: IContractItemSection | null;
  /**
   * The task's own quantity (docs/27), not an item of the schedule: show the
   * unit, never `number` (an inner key) nor `section` (null); `label` is the
   * task's, as it is called now. Always sent;
   * optional in the type, provisional like `section`.
   */
  ownMeasure?: boolean;
}

/** A chapter as a task's share names it. */
export interface IContractItemSection {
  id: string;
  /** Null for a chapter without one: shown without a number. */
  number: string | null;
  label: string;
  position: number;
}

export interface ITaskContractItemShare {
  contractItemId: string;
  plannedQuantity: number;
  /** Where along the road, both ends or neither; left out, none. */
  plannedPkStartM?: number | null;
  plannedPkEndM?: number | null;
  /** In the item's unit a day, above 0; left out, none. */
  dailyRate?: number | null;
}

/** Every item a task covers, replacing what it covered before. */
export interface ISetTaskContractItems {
  items: ITaskContractItemShare[];
}

/**
 * A quantity done on the site, on one task's share of an item. Changed only
 * by a correction, which keeps what it said before; 0 once cancelled.
 */
export interface IQuantityEntry {
  id: string;
  worksiteId: string;
  taskId: string;
  contractItemId: string;
  taskContractItemId: string;
  /** YYYY-MM-DD */
  doneOn: string;
  quantity: number;
  /** Metres from the origin, both or neither: « PK 1+200 à 1+650 ». */
  pkStartM: number | null;
  pkEndM: number | null;
  note: string | null;
  enteredById: string;
  createdAt: string;
  /** How many times it was corrected: its history is behind `corrections`. */
  corrections: number;
}

/** A correction of a recorded quantity: who, when, why, and both versions. */
export interface IQuantityCorrection {
  id: string;
  quantityEntryId: string;
  correctedById: string;
  /** The account's email when it corrected. */
  correctedByLabel: string;
  previous: { doneOn: string; quantity: number; pkStartM: number | null; pkEndM: number | null };
  doneOn: string;
  quantity: number;
  pkStartM: number | null;
  pkEndM: number | null;
  reason: string;
  createdAt: string;
}

/** The entry as it should have been — 0 to cancel it — and why. */
export interface ICorrectQuantity {
  doneOn: string;
  quantity: number;
  pkStartM?: number | null;
  pkEndM?: number | null;
  reason: string;
}

/**
 * `POST /task-contract-items/:id/quantities` (`quantity:record` on the
 * worksite): 201 with the entry recorded.
 *
 * Sent with a `clientId`, the entry is recorded once however many times it is
 * sent — a phone's queue sends again after a lost answer:
 * - the same key, by the same author of the same company, for the same share
 *   (the `:id` of the URL) and the same body: 200 with the entry already
 *   recorded, before any business check (a worksite completed since included);
 * - the key used by another author, on another share or with another body:
 *   409 with `errors: [{ field: 'clientId', code: QUANTITY_ERRORS.clientIdTaken }]`,
 *   and nothing of that entry is sent;
 * - « the same body » is the body **as sent**, before any tidying: `doneOn`,
 *   `quantity`, `pkStartM`, `pkEndM` (absent and `null` alike) and `note`
 *   untrimmed — a queue sends again exactly what it kept;
 * - two sends at once: one records (201), the other gives it back (200).
 * The guards come first all the same: `quantity:record` on the worksite.
 * Without a `clientId`, every send is a new entry, as before.
 *
 * Corrections (`ICorrectQuantity`) are not covered: no queue sends them, and
 * a correction gives the entry's values whole — sent twice, the entry ends the
 * same, with one more line in its history.
 */
export interface IRecordQuantity {
  doneOn: string;
  quantity: number;
  pkStartM?: number | null;
  pkEndM?: number | null;
  note?: string | null;
  /** The entry's key, a UUID made on the phone: one entry however many times it is sent. */
  clientId?: string;
}

export const QUANTITY_ERRORS = {
  clientIdTaken: 'quantities.errors.clientIdTaken',
} as const;

/**
 * One layer of the linear view: a task's share of an item — « couche de base,
 * tranche 1 » — where it was planned along the road and where it is done.
 * Metres only: no price, no amount.
 */
export interface ILinearLayer {
  taskContractItemId: string;
  taskId: string;
  taskLabel: string;
  contractItemId: string;
  number: string;
  label: string;
  unit: string;
  /** `null` when the share was given no stretch. */
  planned: IPkStretch | null;
  /** Merged: overlapping days counted once, cancelled entries left out. */
  done: IPkStretch[];
  doneMetres: number;
  /** Of `planned`, the metres done; `null` without a planned stretch. */
  doneWithinPlannedMetres: number | null;
  /** Entries recorded without a PK: done, but nowhere on the line. */
  entriesWithoutPk: number;
}

/** A worksite's linear view, a page of layers at a time. */
export interface ILinearView {
  worksiteId: string;
  /** From the first to the last PK on the whole worksite — every page shares it. */
  extent: IPkStretch | null;
  layers: ILinearLayer[];
  total: number;
  page: number;
  limit: number;
}

