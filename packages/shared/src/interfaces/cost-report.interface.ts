import type { CostPost, FigureAlertKind, FinanceAlertKind } from '../enums/cost.enums';
import type { MaterialUnit } from '../enums/material.enums';
import type { Translations } from './equipment.interface';

/**
 * The cost of a worksite (docs/20), read from two places that never share a
 * response — never one response with fields hidden by role:
 *
 * - GET /worksites/:worksiteId/figures            worksite:read → IWorksiteFigures
 *     No amount, for anyone. `plan` always, like the planning itself
 *     (GET /worksites/:id/plan); `materials` only with `purchase:read` on the
 *     worksite — what was received is purchases. Without it the block is
 *     absent from the response — not null, not empty. (`plan:read` and
 *     `material:read` are the company's catalogues, not rights on a worksite.)
 * - GET /worksites/:worksiteId/finances           worksite:read + budget:read → IWorksiteFinances
 * - GET /worksites/:worksiteId/finances/tasks     worksite:read + budget:read → ITaskFinance[]
 * - PUT /worksite-tasks/:taskId/budget            budget:manage → ITaskFinance
 *     409 `budgetChanged` when the version is not the one read.
 * - GET /finances/worksites                       → IWorksiteFinanceSummary[]
 *     Only the worksites where the caller holds `budget:read`; nothing else
 *     is summed. Empty list for one who holds it nowhere.
 *
 * A worksite out of reach, or another company's: 404. Without `budget:read`
 * on the worksite: 403 on the finances routes. An outside party: 403 on them
 * always, whatever its profile. Nothing these routes return is kept on a
 * device. Every amount is a whole number of millimes; every day `YYYY-MM-DD`
 * in Tunis.
 */

/** What was not entered, and makes the figures short — counts, never amounts. */
export interface IFigureGaps {
  /**
   * Dates of the roll call with a day not validated yet: a date of twelve
   * workers left unvalidated is one date to validate — what the foreman does.
   */
  unvalidatedDays: number;
  /** Worker-days worked on no task — one per worker and date: counted to the worksite, on the « unassigned » line. */
  unassignedDays: number;
  /** Expenses not cancelled, on no task — but for a subcontract's payments, which cost no line. A task with expenses cannot be removed (`onDelete: Restrict`). */
  unassignedExpenses: number;
}

export interface IFigureAlert {
  kind: FigureAlertKind;
  /** The task it is about; null for the worksite as a whole or a material. */
  taskId: string | null;
  /** The material it is about (`overconsumption`). */
  materialId: string | null;
  /**
   * What it is about, to read without a lookup: the task's label; for a
   * material, the organization's own label — null for one of the catalog,
   * named by its `labels` in the materials block.
   */
  label: string | null;
}

/** A task of the plan, as the figures show it. */
export interface ITaskFigure {
  taskId: string;
  parentId: string | null;
  label: string;
  isControl: boolean;
  /** 0–100. */
  progress: number;
  plannedStart: string | null;
  plannedEnd: string | null;
  /** At the current pace; the planned end while there is no progress. */
  forecastEnd: string | null;
  /** Forecast built on less than `FRAGILE_PROGRESS` % of progress. */
  fragile: boolean;
}

/** Under `worksite:read`, like the planning. */
export interface IPlanFigures {
  progress: number;
  plannedEnd: string | null;
  forecastEnd: string | null;
  fragile: boolean;
  tasks: ITaskFigure[];
  /** `late`, `controlMissing`. */
  alerts: IFigureAlert[];
}

/**
 * A material received on the worksite against what its tasks need. Received
 * in two units (tonnes on one order, cubic metres on another): one line per
 * unit, each compared on its own — never converted.
 */
export interface IMaterialFigure {
  /** A material of the catalog, or one of the organization's own. */
  materialId: string;
  /** The catalog's labels; empty for an organization's own material, see `label`. */
  labels: Translations;
  /** Set for an organization's own material, `null` for one of the catalog. */
  label: string | null;
  /** Unit of what was received (the order lines'). */
  unit: MaterialUnit;
  received: number;
  /** Σ of the tasks' needs; null when no task needs it. */
  needed: number | null;
  /** The catalog material's unit, in which the needs are counted. */
  neededUnit: MaterialUnit | null;
  /** Same unit on both sides: only then compared. */
  comparable: boolean;
  overconsumed: boolean;
}

/** Under `purchase:read` on the worksite. */
export interface IMaterialFigures {
  materials: IMaterialFigure[];
  /** `overconsumption`. */
  alerts: IFigureAlert[];
}

/** No amount at any depth: a test holds that, on the type and on a real response. */
export interface IWorksiteFigures {
  worksiteId: string;
  /** The day it was worked out, in Tunis. */
  asOf: string;
  /**
   * What the company has left to enter. Absent: not for the one who reads — a
   * screen shows nothing of it, never « nothing missing » nor 0.
   */
  gaps?: IFigureGaps;
  /** Always there. Optional in the type for the screens written before; to be made required. */
  plan?: IPlanFigures;
  /** Only with `purchase:read` on the worksite. */
  materials?: IMaterialFigures;
}

/** One post: what it cost to date, what is committed and not cost yet, against its budget. */
export interface IPostFinance {
  post: CostPost;
  costToDate: number;
  /** Ordered and not received; machine days still to come. Never added to the cost. */
  committed: number;
  /** Null when there is no budget for that post. */
  budget: number | null;
}

export interface IFinanceAlert {
  kind: FinanceAlertKind;
  /** Null for the whole. */
  post: CostPost | null;
  /** Null for the worksite. */
  taskId: string | null;
  /** The task's label; null for the worksite or a post. Not an amount. */
  label: string | null;
}

export interface IFinanceGaps extends IFigureGaps {
  /** Days worked at no rate: counted 0. */
  unratedDays: number;
  /** Machines booked at no price: counted 0. */
  unpricedAssignments: number;
}

/** `budget:read` on the worksite. */
export interface IWorksiteFinances {
  worksiteId: string;
  asOf: string;
  /** The five, in `CostPost` order. */
  posts: IPostFinance[];
  costToDate: number;
  committed: number;
  /** Σ of the tasks' budgets when any task has one; otherwise the worksite's total budget. */
  budget: number | null;
  /** budget − costToDate. */
  variance: number | null;
  /** Quantities done × contract prices; null without a contract. */
  producedValue: number | null;
  /** Σ contract quantity × unit price; null without a contract. */
  contractAmount: number | null;
  /** producedValue − costToDate. */
  marginToDate: number | null;
  /** contractAmount − forecastCost. */
  expectedMargin: number | null;
  forecastCost: number | null;
  fragile: boolean;
  /** Overrun, warning, drift — the whole, each post, each task. */
  alerts: IFinanceAlert[];
  gaps: IFinanceGaps;
}

/** A line of budget against actual. `taskId` null: the « unassigned » line. */
export interface ITaskFinance {
  taskId: string | null;
  parentId: string | null;
  label: string | null;
  progress: number | null;
  /** Materials show only their budget here: their cost is the worksite's (docs/20, question 4). */
  posts: IPostFinance[];
  costToDate: number;
  /**
   * On a task: the budget of every post but materials, whose cost is the
   * worksite's — so `variance` and `forecastCost` compare like with like. A
   * line with children: the sum of theirs, and of its own if it has one.
   */
  budget: number | null;
  variance: number | null;
  /** Never below the cost to date. */
  forecastCost: number | null;
  /** The version the budget was read at. */
  version: number;
  /**
   * The line was given children after it held a budget of its own: that
   * budget still counts, and the screen says so — to move it to the children,
   * then take it off: a `PUT` with every post `null`, at this `version`, the
   * only one a line with children takes.
   */
  budgetOnParent: boolean;
}

/** A task's budget, by post; null leaves a post without budget. */
export interface ITaskBudgetUpdate {
  posts: Record<CostPost, number | null>;
  version: number;
}

/** A line of the direction view: worksites in progress where the caller holds `budget:read`. */
export interface IWorksiteFinanceSummary {
  worksiteId: string;
  code: string;
  name: string;
  budget: number | null;
  costToDate: number;
  progress: number;
  expectedMargin: number | null;
  plannedEnd: string | null;
  forecastEnd: string | null;
  alertCount: number;
  /** For the default order: overrun, then drift, then late, then the rest. */
  risk: FinanceAlertKind.OVERRUN | FinanceAlertKind.DRIFT | FigureAlertKind.LATE | null;
}

export const COST_ERRORS = {
  invalid: 'form.errors.invalid',
  /** 409: the task's budget changed since it was read. */
  budgetChanged: 'costs.errors.budgetChanged',
  /** 400: a budget is entered on a lowest line only; a line with children is their sum — it takes only every post `null`, to take off the one it held before. */
  budgetOnParent: 'costs.errors.budgetOnParent',
} as const;
