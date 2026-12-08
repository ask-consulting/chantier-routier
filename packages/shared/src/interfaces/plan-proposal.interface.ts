/**
 * The planning proposed from a worksite's schedule of prices (docs/28, step 1:
 * without a plan of the library).
 *
 * - `GET /worksites/:worksiteId/plan/proposal` (`worksite:manage` and `contract:read`): computed,
 *   nothing written. Read again after a 409 `contractChanged`.
 * - `POST /worksites/:worksiteId/plan/from-proposal` (`worksite:manage` and `contract:manage`,
 *   the right that links tasks to the schedule everywhere), the
 *   proposal as the person left it (`IPlanProposalInput`): one transaction
 *   creates the phases, their tasks and each task's link to its item, with
 *   the item's whole quantity; 201, the planning as `GET …/plan` reads it.
 *
 * Order: the arrays' order is the planning's — phases, then the tasks of each.
 * The proposal follows the schedule: an item under a chapter (docs/28) goes
 * to its chapter's phase, the chapters in their order (`position`); an item
 * under none to its family's, a family where its first item stands; « Travaux »
 * (`family:other`) last. A schedule without chapters proposes families only.
 * The tasks in the items' order. A chapter whose items are all skipped makes
 * no phase. No position field: the order sent is the order created.
 *
 * Keys: a task's is its item's id (a uuid); a phase's is never one —
 * `family:<name>` or `section:<chapter id>` from the API, `new:` and 1 to 40
 * letters, digits, `_` or `-` for a phase the person adds (a uuid fits) — any
 * other: 400, as a body malformed. A phase's key only groups and names a line:
 * nothing is written from it, a chapter's id included. One `params.key` names
 * the line a 400 refuses, either kind: never build a phase's key from a uuid
 * alone.
 *
 * No dates and no dependencies at this step: they come with the plan of the
 * library (docs/28, step 7). A phase sent empty is not created.
 */
export interface IPlanProposal {
  /** The schedule the proposal was computed on: sent back as is; changed since, 409 `contractChanged`. */
  contractVersion: string;
  phases: IProposedPhase[];
  /** Items given no task, shown read only with their reason: sent back in a phase, 400 `unknownItem`. */
  skipped: IProposedSkip[];
}

/**
 * The families a proposal groups items in, a closed list: the web names a
 * phase from its key, in the person's language; the API's label (French) is
 * the fallback. Not `PlanNodeLevel`: a family is only a proposal's grouping.
 */
export const PLAN_PROPOSAL_FAMILIES = ['roadway', 'sidewalks', 'drainage', 'signage', 'other'] as const;
export type PlanProposalFamily = (typeof PLAN_PROPOSAL_FAMILIES)[number];
export type PlanProposalFamilyKey = `family:${PlanProposalFamily}`;
/** A phase from a chapter of the schedule (docs/28): its key carries the chapter's id. */
export type PlanProposalSectionKey = `section:${string}`;

export interface IProposedPhase {
  /**
   * One of `PLAN_PROPOSAL_FAMILIES`, prefixed: the web translates the phase's
   * name from it. Or a chapter's: named by its label, as is.
   */
  key: PlanProposalFamilyKey | PlanProposalSectionKey;
  /**
   * A family's: the fallback name, in French — « Chaussée », « Trottoirs »,
   * « Assainissement », « Signalisation », « Travaux ». A chapter's: its
   * number then its label (« A · Construction des chaussées », the separator of the phone's chapters), or its label
   * alone — cut to `PLAN_LABEL_MAX` characters, ending « … », as a task's.
   */
  label: string;
  tasks: IProposedTask[];
}

export interface IProposedTask {
  /** The item's id: the line's stable key. */
  key: string;
  contractItemId: string;
  /** The item's label, cut to `PLAN_LABEL_MAX` (ending « … ») when longer. */
  label: string;
  /** Shown beside the line; not sent back. */
  number: string;
  unit: string;
  quantity: number;
}

export type PlanProposalSkipReason = 'zeroQuantity';

export interface IProposedSkip {
  contractItemId: string;
  number: string;
  label: string;
  reason: PlanProposalSkipReason;
}

/** The proposal as the person validates it: renamed, moved, removed — never an item twice. */
export interface IPlanProposalInput {
  contractVersion: string;
  phases: {
    key: string;
    /** Trimmed; 1 to `PLAN_LABEL_MAX` characters, no bidi mark. */
    label: string;
    tasks: { key: string; contractItemId: string; label: string }[];
  }[];
}

/** The bounds of a validation, the same on the web before sending. */
export const PLAN_PROPOSAL_LIMITS = {
  /** Phases sent, empty ones included. */
  phases: 100,
  /** Tasks sent, all phases together: the rows an import reads at most. */
  tasks: 2_000,
} as const;

/** The codes of a proposal refused; a 400 names its line by `params.key`. */
export const PLAN_PROPOSAL_ERRORS = {
  /** 409: the schedule changed since the proposal — an item's chapter included: read a new one. */
  contractChanged: 'planning.errors.contractChanged',
  /** 409: the worksite has a planning already — two are never merged. */
  planExists: 'planning.errors.planExists',
  /** 400: no item with a quantity to propose from. */
  emptyContract: 'planning.errors.emptyContract',
  /** 400: an item no longer in the schedule, or one skipped. */
  unknownItem: 'planning.errors.unknownItem',
  /** 400: an item in two tasks. */
  duplicateItem: 'planning.errors.duplicateItem',
  /** 400: a label empty once trimmed, longer than `PLAN_LABEL_MAX`, or holding a control or bidi mark. */
  labelInvalid: 'planning.errors.labelInvalid',
  /** 400: a key used twice. */
  duplicateKey: 'planning.errors.duplicateKey',
  /** 400: more phases or tasks than `PLAN_PROPOSAL_LIMITS`. */
  tooManyLines: 'planning.errors.tooManyLines',
} as const;

/** `params` of a 400: the line refused. */
export interface IPlanProposalLineParams {
  key: string;
}
