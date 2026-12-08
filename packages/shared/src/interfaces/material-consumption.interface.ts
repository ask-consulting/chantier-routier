import { MaterialUnit } from '../enums/material.enums';
import { Translations } from './equipment.interface';
import { PLAN_EDIT_ERRORS } from './worksite-plan.interface';

/**
 * What a site used of a material, task by task (docs/25): one line, recorded
 * by a person, for a lowest task of a worksite, a material, a quantity in the
 * material's unit, and a day in Tunis. Never a price: the phone keeps no amount.
 */

/** The most a line holds, in the material's unit (docs/25 §2, the back's DTO). */
export const CONSUMPTION_QUANTITY_MAX = 1_000_000;
/** Decimals a quantity may carry. */
export const CONSUMPTION_QUANTITY_DECIMALS = 3;
/**
 * How many days back a line is recorded, cancelled or replaced, on Tunis's
 * clock: `usedOn ≥ today − 7`, today being day 0 — eight days in all. A cancel
 * or a replace is bounded by the existing line's `usedOn`, then the new one's.
 */
export const CONSUMPTION_DAYS_BACK = 7;
/** The longest period `GET …/material-consumptions` reads, in days. */
export const CONSUMPTION_PERIOD_MAX_DAYS = 31;

/**
 * `POST /worksites/:id/material-consumptions`, and the body of
 * `POST /material-consumptions/:id/replace`. Idempotent by `clientId` and the
 * body's print: 201 the first time; the same body sent again after a cut
 * records nothing more and answers the same line with 200; another body, or
 * another author, under that key is `clientIdTaken`. Looked at before
 * anything else. On a replace, the key is the **new** line's `clientId`, and
 * its replay answers 200 even though the old line is cancelled by then.
 */
export interface IRecordConsumption {
  /** UUID v4: the key of the phone's queue. */
  clientId: string;
  /** A lowest line of the worksite's planning. */
  taskId: string;
  /** From the common catalog, or the organization's own (not archived). */
  materialId: string;
  /** > 0, `CONSUMPTION_QUANTITY_DECIMALS` decimals at most, ≤ `CONSUMPTION_QUANTITY_MAX`, in the material's unit. */
  quantity: number;
  /** `YYYY-MM-DD`: today in Tunis, or one of the `CONSUMPTION_DAYS_BACK` days before. Never a day to come. */
  usedOn: string;
}

/** A line as read: `GET /worksites/:id/material-consumptions?from=&to=&taskId=`, the most recent first. */
export interface IMaterialConsumption {
  id: string;
  clientId: string;
  taskId: string;
  materialId: string;
  /** The common catalog's words; empty for one of the organization's own. */
  labels: Translations;
  /** One of the organization's own: its name; `null` for the catalog's. */
  label: string | null;
  /** Always the material's: never entered, never converted. */
  unit: MaterialUnit;
  quantity: number;
  usedOn: string;
  recordedByLabel: string;
  recordedAt: string;
  /** Cancelled, or replaced: who and when stay traced; the line stays listed, out of the totals. */
  cancelledAt: string | null;
  cancelledByLabel: string | null;
  /** The correction that replaced it (`/replace`, one transaction). */
  replacedById: string | null;
}

/** The codes the consumption routes answer with, in `errors[].code`. All final on the phone. */
export const CONSUMPTION_ERRORS = {
  /** 404: the worksite or the task is another organization's — its existence unsaid; 403: the right missing on a worksite seen. */
  notYours: 'consumptions.errors.notYours',
  /** 409: the line has lines under it now — the same code as the planning's. */
  taskHasChildren: PLAN_EDIT_ERRORS.taskHasChildren,
  /** 409: the worksite is completed — the same code as the planning's. */
  worksiteCompleted: PLAN_EDIT_ERRORS.worksiteCompleted,
  /** 400: unknown material, or one of the organization's own that is archived. */
  materialUnknown: 'consumptions.errors.materialUnknown',
  /** 400: a day to come, or more than `CONSUMPTION_DAYS_BACK` days back — for a cancel or a replace too. */
  usedOnOutOfRange: 'consumptions.errors.usedOnOutOfRange',
  /** 409: cancelled or replaced already (under another key, for a replace). A cancel takes it as done; a replace does not. */
  alreadyCancelled: 'consumptions.errors.alreadyCancelled',
  /** 409: this `clientId` already names another line: do not take it as recorded. */
  clientIdTaken: 'consumptions.errors.clientIdTaken',
} as const;
