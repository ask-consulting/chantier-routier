import { PayMode, PlanNodeLevel } from '../enums/plan.enums';
import type { ILastControlCheck } from './control-check.interface';

/** One line of a worksite's planning. A line with children takes their dates. */
export interface IWorksiteTask {
  id: string;
  level: PlanNodeLevel;
  label: string;
  isControl: boolean;
  plannedStart: string | null;
  plannedEnd: string | null;
  /** 0 to 100. Entered on the lowest lines, calculated on the others. */
  progress: number;
  /**
   * The line is linked to contract items: its progress comes from the
   * quantities recorded, and is not entered by hand.
   *
   * @deprecated Read `progressBy === 'quantities'`. Still sent, and kept in
   * the contract on purpose: the phone apps already installed read it, and
   * without it would take a measured task for one entered by hand. It goes
   * with the 410 of `PATCH …/progress` (docs/27, step 4), not before — the
   * API's tests check it is sent.
   */
  progressFromQuantities?: boolean;
  /** A control line's latest check, `null` while none was made. Absent on a line that is not a control. */
  lastCheck?: ILastControlCheck | null;
  /*
   * The progress measured or marked (docs/27). Optional until the API sends
   * them (its second PR); then required, and `progressFromQuantities` goes.
   */
  /** Where the progress comes from, said outright: never inferred from `measure`. */
  progressBy?: TaskProgressBy;
  /** Measured, in one unit: planned, done, unit. `null` otherwise — mixed units included (`progressBy` still says `quantities`). */
  measure?: ITaskMeasureFigures | null;
  /** Marked done: when — the latest `done` not followed by a `reopened`. `null`: not done. */
  doneAt?: string | null;
  /** Who marked it; `null` with a `doneAt`: taken over from a percentage entered before (docs/27), said in words by the client. Absent for an outside party: who marked it is the company's to say. */
  doneByLabel?: string | null;
  /** The latest event of the box (`done` or `reopened`), `null` with none: the `basedOn` to send back. */
  completionId?: string | null;
  /*
   * Dependencies, milestones, actual dates (docs/33). Optional until the API
   * sends them, then required — the same path as `progressBy`.
   */
  /** A one-day line, its progress by the « done » box; never a control (docs/33 §3.2). */
  isMilestone?: boolean;
  /** The first day of a fact on the line, on the site's day; `null`: not started. Worked out, never entered. A date, nothing more. */
  actualStart?: string | null;
  /** The day it reached 100 %, on the site's day; `null`: not finished. */
  actualEnd?: string | null;
  children: IWorksiteTask[];
}

/** The kinds of dependency (docs/33 §3.1): finish to start only, for the MVP. */
export enum TaskLinkKind {
  FINISH_START = 'finish_start',
}

/** « B starts `lagDays` after A ends »: between lowest lines of one worksite (docs/33). */
export interface ITaskLink {
  id: string;
  predecessorId: string;
  successorId: string;
  kind: TaskLinkKind;
  /** Calendar days; negative: an overlap. Within `TASK_LINK_LAG_MIN`..`TASK_LINK_LAG_MAX`. */
  lagDays: number;
}

/** The lag's bounds, in calendar days — the database's CHECK says the same. */
export const TASK_LINK_LAG_MIN = -60;
export const TASK_LINK_LAG_MAX = 365;
/** The most links a worksite holds (409 `linkLimit`): it also bounds the cycle check. */
export const TASK_LINKS_MAX = 2000;
/** How many labels a `linkCycle` refusal names, then `truncated: true`. */
export const TASK_LINK_CYCLE_PATH_MAX = 20;

/** `POST /worksites/:worksiteId/plan/links` (`worksite:manage`): 201 `{ id }`. */
export interface ICreateTaskLink {
  predecessorId: string;
  successorId: string;
  lagDays: number;
  /** `finish_start` when absent. */
  kind?: TaskLinkKind;
}

/** `PATCH /task-links/:id` (`worksite:manage`): 204. */
export interface IUpdateTaskLink {
  lagDays: number;
}

/** The `params` of a `linkCycle` refusal: the loop's labels, the first `TASK_LINK_CYCLE_PATH_MAX`. */
export interface ILinkCycleParams {
  path: string[];
  truncated?: true;
}

/**
 * Where a line's progress comes from (docs/27):
 * - `quantities`: measured — items of the schedule, or the task's own quantity;
 * - `done`: a box, 0 or 100;
 * - `control`: a control line, from its latest check;
 * - `children`: a parent, the weighted average of its lines;
 * - `requalify`: a percentage entered before, read only, until measured or marked done.
 */
export type TaskProgressBy = 'quantities' | 'done' | 'control' | 'children' | 'requalify';

export interface ITaskMeasureFigures {
  planned: number;
  done: number;
  unit: string;
  /**
   * `true`: the task's own quantity (docs/27), changed by `PATCH …/measure`;
   * `false`: items of the schedule. Only a line whose `progressBy` is `done`
   * or `requalify` may be given one by `POST …/measure` — not by the absence
   * of `measure`: items in several units give `progressBy: 'quantities'` and
   * no `measure`, and a `POST` there is refused (`taskMeasureMixed`). Always
   * sent; optional in the type, provisional like `ITaskContractItem.ownMeasure`.
   */
  ownMeasure?: boolean;
}

/** The `params` of a `doneChanged` refusal: the latest event, who made it, and what it was. */
export interface IDoneChangedParams {
  /** `null`: the takeover of a percentage entered before — the client says it in the reader's language. */
  byLabel: string | null;
  kind: 'done' | 'reopened';
}

/** The most a reopening's reason holds, trimmed. */
export const PROGRESS_REASON_MAX = 500;

/**
 * `POST /worksite-tasks/:id/done` — idempotent by `clientId` and the body's
 * print: 201, then 200 for the same body again; checked against `basedOn`
 * only after the key.
 */
export interface IMarkTaskDone {
  /** UUID v4: the key of the phone's queue. */
  clientId: string;
  /** The task's latest event as read (`completionId`), `null` for none. Another since: 409 `doneChanged`. */
  basedOn: string | null;
}

/** `POST /worksite-tasks/:id/reopen` — online only, under `progress:reopen`. */
export interface IReopenTask {
  /** 1 to `PROGRESS_REASON_MAX` characters, trimmed. */
  reason: string;
  basedOn: string | null;
}

/** `GET /worksite-tasks/:id/completions`, the most recent first. */
export interface ICompletionEvent {
  id: string;
  kind: 'done' | 'reopened';
  at: string;
  /**
   * `null`: the takeover of a percentage entered before (docs/27) — never a word in one language from the API.
   * Absent for an outside party, with the reason: it reads what happened and when, not who nor why.
   */
  byLabel?: string | null;
  /** The reason of a reopening; `null` for a `done`. Absent for an outside party. */
  reason?: string | null;
}

/**
 * A task's own quantity, for a task with no item of the schedule (docs/27),
 * under `worksite:manage` on the task's worksite — the planning's right, never
 * the schedule's nor its prices.
 *
 * - `POST /worksite-tasks/:id/measure`: gives it one; 201, the task's share as
 *   `GET …/contract-items` reads it (`ownMeasure: true`). Quantities are then
 *   recorded on that share as on any other, offline queue included.
 * - `PATCH /worksite-tasks/:id/measure`: changes its unit, its planned quantity
 *   or both; 200, the share. 404 when the task has none. The unit no longer
 *   changes once a quantity is recorded (409 `contractItemMeasured`, field `unit`).
 *
 * Refused, 409: a task with items of the schedule, or a second `POST`
 * (`taskMeasureMixed`); a task marked done (`taskDone`); a control line
 * (`taskIsControl`); a line with lines under it (`taskHasChildren`); a
 * completed worksite (`worksiteCompleted`). And `PUT …/contract-items` on a
 * task with its own quantity: `taskMeasureMixed`, whatever the caller's rights.
 *
 * Stored as an item of origin `task` (price 0): never on the schedule, a
 * statement, the cost, the linear view, an import or a proposed planning.
 */
export interface ITaskOwnMeasure {
  /** As an item's: 1 to `CONTRACT_ITEM_UNIT_MAX` characters. */
  unit: string;
  /** More than 0, up to `CONTRACT_QUANTITY_MAX`, three decimals at most. */
  plannedQuantity: number;
}

/** `PATCH /worksite-tasks/:id/measure`: one of them at least. */
export type IUpdateTaskOwnMeasure = Partial<ITaskOwnMeasure>;

export interface IWorksitePlan {
  tasks: IWorksiteTask[];
  /** The worksite's dependencies (docs/33). Optional until the API sends them. */
  links?: ITaskLink[];
}

/** Names exactly one source: a reference plan or one of the organization's. */
export interface IInitializeWorksitePlan {
  templateId?: string;
  organizationPlanId?: string;
  /** The language to copy reference labels in. French by default. */
  locale?: string;
}

/**
 * A line added to a worksite's planning by hand, under `worksite:manage` on
 * the worksite (`plan:manage` is the library of plans, not a worksite's).
 * Answered 201 with the line, its children empty.
 *
 * - `parentId` left out: a phase; under a phase, a task; under a task, a
 *   subtask — nothing deeper (400 `taskTooDeep`).
 * - Under a lowest line already used — progress, contract items, days,
 *   assignments, materials, budget, expenses, journal, controls, rates, a
 *   lump sum paid: 409 `taskInUse`. What it holds never moves to the new
 *   line; add one beside it instead.
 * - `afterId` left out: last among its siblings; otherwise right after that
 *   sibling — a line that is not one, 400 `afterNotSibling`.
 * - Dates both or neither, the start not after the end. A line's parent loses
 *   its own dates: it takes its children's.
 * - A parent, a sibling or a line of another worksite: 404, as unknown.
 * - Allowed on a worksite with no planning yet: the planning is its lines,
 *   the first phase added starts it. Refused on a completed worksite (409
 *   `worksiteCompleted`).
 * - A label empty once trimmed, or longer than `PLAN_LABEL_MAX`: 400 on
 *   `label`, its code that of the rule broken (`form.errors.label.*`, as
 *   every validation of the API). `null`, there or on a date: 400 — a change
 *   never clears.
 *
 * A control goes to a lowest line only. One sent while the line was lowest,
 * arriving once lines were added under it (a phone's offline queue): 409
 * `taskHasChildren` on `taskId`, nothing written. Days and quantities need
 * an assignment or a contract item, which make the line used: nothing is
 * added under it. An expense or a journal note may go on any line, a phase
 * too (`taskOptions`): one arriving on a line that has children since stays
 * on it.
 */
export interface IAddWorksiteTask {
  parentId?: string;
  /** Trimmed; 1 to `PLAN_LABEL_MAX` characters. */
  label: string;
  afterId?: string;
  plannedStart?: string;
  plannedEnd?: string;
}

/**
 * A line's change: its label at any level, its dates on a lowest line only
 * (400 `taskDatesFromChildren` otherwise) — both dates or neither. At least
 * one of them. A completed worksite refuses it (409 `worksiteCompleted`).
 *
 * Answered as before: 204, the screen reads the planning again.
 *
 * Deleting a line (`DELETE /worksite-tasks/:id`, `worksite:manage`) takes its
 * whole subtree, 204, with what only describes it: assignments of workers and
 * machines, materials, budget, contract items with no quantity recorded.
 * Refused, 409 `taskHasRecords`, while a line of it holds a fact recorded:
 * days, quantities, expenses (cancelled ones too), controls, journal notes,
 * rate history, a lump sum paid in a closed month. The screen counts the
 * lines it takes; the API says nothing more. A line deleted, or of another
 * worksite: 404, as an unknown one.
 */
export interface IUpdateWorksiteTask {
  label?: string;
  plannedStart?: string;
  plannedEnd?: string;
  /** docs/33 §3.2: one day, the « done » box, never a control. */
  isMilestone?: boolean;
}

/** The longest label of a planning line. */
export const PLAN_LABEL_MAX = 200;

/** The codes of the planning's edits refused. */
export const PLAN_EDIT_ERRORS = {
  /** 400: under a subtask — the planning has three levels. */
  taskTooDeep: 'form.errors.taskTooDeep',
  /** 400: `afterId` is not a line beside the new one. */
  afterNotSibling: 'form.errors.afterNotSibling',
  /** 409: a line under a lowest line that holds records — add one beside it. */
  taskInUse: 'form.errors.taskInUse',
  /** 409: a control on a line that has lines under it now — sent before they were added. */
  taskHasChildren: 'form.errors.taskHasChildren',
  /** 409: a line of the subtree holds records — it is not deleted. */
  taskHasRecords: 'form.errors.taskHasRecords',
  /**
   * 409, field `worksiteId`, on deleting the whole planning: a day's history
   * (a correction, before or after a move) names one of its lines — kept while
   * it does. The planning can still be edited line by line.
   */
  planHasRecords: 'form.errors.planHasRecords',
  /** 409: the worksite is completed — its planning no longer changes. */
  worksiteCompleted: 'form.errors.worksiteCompleted',
  /** 409: a task has items of the schedule or its own quantity, never both (docs/27). */
  taskMeasureMixed: 'form.errors.taskMeasureMixed',
  /** 409, field `plannedQuantity`: the task is marked done — reopen it before giving it a quantity of its own (docs/27). */
  taskDone: 'form.errors.taskDone',
  /** 409, field `plannedQuantity`: a control line — its progress comes from its checks, never a quantity. */
  taskIsControl: 'form.errors.taskIsControl',
  /** 400: the start after the end. */
  taskEndBeforeStart: 'form.errors.taskEndBeforeStart',
  /** 400: dates on a line with children — it takes theirs. */
  taskDatesFromChildren: 'form.errors.taskDatesFromChildren',
  /* Dependencies and milestones (docs/33 §4.3). */
  /** 400: a line linked to itself. */
  linkSelf: 'form.errors.linkSelf',
  /** 400, field `lagDays`: outside `TASK_LINK_LAG_MIN`..`TASK_LINK_LAG_MAX`. */
  linkLagRange: 'form.errors.linkLagRange',
  /** 409: one of the two lines has lines under it — links join lowest lines only. */
  linkNotLeaf: 'form.errors.linkNotLeaf',
  /** 409: this link exists already. */
  linkExists: 'form.errors.linkExists',
  /** 409: the link would close a loop; `params`: `ILinkCycleParams`. */
  linkCycle: 'form.errors.linkCycle',
  /** 409: the worksite holds `TASK_LINKS_MAX` links already. */
  linkLimit: 'form.errors.linkLimit',
  /** 409: a line under a linked line — add it beside. */
  taskHasLinks: 'form.errors.taskHasLinks',
  /** 400: a milestone with two different dates. */
  milestoneHasDuration: 'form.errors.milestoneHasDuration',
  /** 409: a milestone and a control at once. */
  milestoneIsControl: 'form.errors.milestoneIsControl',
  /** 409: a milestone with a quantity or contract items. */
  milestoneMeasured: 'form.errors.milestoneMeasured',
} as const;

export interface IUpdateTaskProgress {
  /** 0 to 100, on a lowest line. */
  progress: number;
  /**
   * The progress read before the change. Sent, and no longer the line's:
   * 409 `progressChanged`, to read again — what a phone sending from its
   * offline queue needs. Left out, the change is made as before.
   */
  previousProgress?: number;
}

/** The codes of the progress's refusals. */
export const PROGRESS_ERRORS = {
  /** 409: the progress changed since it was read. */
  progressChanged: 'planning.errors.progressChanged',
  /** 400: a control line takes its progress from its checks only. */
  controlByCheck: 'planning.errors.controlByCheck',
  /**
   * 409, field `basedOn`: another event since the one read — final on the
   * phone. `params: IDoneChangedParams` names who made the latest, for « déjà
   * marquée faite par {nom} ».
   */
  doneChanged: 'progress.errors.doneChanged',
  /** 409: reopening a task that is not done. */
  notDone: 'progress.errors.notDone',
  /** 400: the box on a measured task — its progress is its quantities'. */
  measured: 'progress.errors.measured',
  /** 410: a percentage entered by hand — removed; an older app shows it as final. */
  manualRemoved: 'progress.errors.manualRemoved',
  /** 400, field `reason`: empty or blank. */
  reasonRequired: 'progress.errors.reasonRequired',
  /** 400, field `reason`: longer than `PROGRESS_REASON_MAX` (`params.max`). */
  reasonTooLong: 'progress.errors.reasonTooLong',
  /** 409, field `clientId`: the key already took another mark — another task, author or `basedOn`. Final on the phone. */
  clientIdTaken: 'progress.errors.clientIdTaken',
} as const;

/** How a worksite is doing, in one word: what the cards and the badges show. */
export type WorksiteHealth = 'late' | 'control' | 'ok';

export interface IMyWorksitePhase {
  label: string;
  plannedStart: string | null;
  plannedEnd: string | null;
  progress: number;
}

export interface IMyWorksiteStep {
  label: string;
  plannedStart: string | null;
  isControl: boolean;
}

/** A worksite as « mes chantiers » shows it, its figures calculated from its planning. */
export interface IMyWorksite {
  id: string;
  code: string;
  name: string;
  client: string | null;
  plannedStartDate: string | null;
  plannedEndDate: string | null;
  health: WorksiteHealth;
  progress: number;
  /** Where the planning says it should be today. */
  plannedProgress: number;
  /** Days since the oldest unfinished line should have ended. `0` when none is overdue. */
  delayDays: number;
  phases: IMyWorksitePhase[];
  /** The next lines to do, the earliest first. */
  nextSteps: IMyWorksiteStep[];
  memberCount: number;
}

/**
 * Somebody whose access covers the worksite, with the profile they hold on it.
 * `allWorksites`: covered because the access spans every worksite — such a
 * member is not added or removed from one worksite's team.
 */
export interface IWorksiteMember {
  userId: string;
  firstName: string;
  lastName: string;
  /** Absent for an outside party reading the team: the name of the profile is all it sees. */
  profileId?: string;
  profileName: string;
  allWorksites: boolean;
}

/** The team of one worksite: who, with which profile. Members on every worksite are left as they are. */
export interface IUpdateWorksiteMembers {
  members: { userId: string; profileId: string }[];
}

/** A worker on a task. `rate` is withheld from whoever cannot read budgets. */
export interface ITaskWorker {
  id: string;
  taskId: string;
  workerId: string;
  workerName: string;
  qualification: string | null;
  payMode: PayMode;
  /** In the currency's smallest unit: per hour, per day, or for the whole task. */
  rate?: number;
}

/** A machine booked on the worksite, put on one of its tasks. */
export interface ITaskEquipment {
  id: string;
  taskId: string;
  equipmentAssignmentId: string;
  designation: string;
  startDate: string;
  endDate: string;
}

/** Everybody and everything on the tasks of one worksite. */
/**
 * A worker attached to the worksite itself, on no task — the guard, the
 * driver. Their days are costed on the worksite as general costs. `rate` is
 * withheld from whoever cannot read budgets.
 */
export interface IWorksiteWorker {
  id: string;
  worksiteId: string;
  workerId: string;
  workerName: string;
  qualification: string | null;
  /** By the day or the hour only: a lump sum needs a task. */
  payMode: PayMode;
  rate?: number;
}

export interface IAttachWorksiteWorker {
  workerId: string;
  payMode: PayMode;
  /** The worker's rate by default. */
  rate?: number;
}

export interface ITaskTeam {
  workers: ITaskWorker[];
  equipment: ITaskEquipment[];
  /** The workers attached to the worksite on no task. */
  crew: IWorksiteWorker[];
}

export interface IAssignTaskWorker {
  workerId: string;
  payMode: PayMode;
  /** Required by the task; by the hour or the day, the worker's rate by default. */
  rate?: number;
}

export interface ILinkTaskEquipment {
  equipmentAssignmentId: string;
}
