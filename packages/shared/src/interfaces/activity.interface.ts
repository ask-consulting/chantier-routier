import { ControlResult } from '../enums/control.enums';
import { ExpenseType } from '../enums/expense.enums';
import { HseEventKind, SAFETY_TALK_TOPICS, type SafetyTalkTopic } from '../enums/hse.enums';
import { SignatureMode } from '../enums/measurement.enums';
import { Permission } from '../enums/permission.enums';

/**
 * The worksite's activity feed (docs/26): what was done on the site, newest
 * first, read under `worksite:read`.
 *
 * - **Never an amount, never anything of pay, never a free text.** Each
 *   kind's `params` are listed below, key by key: a number, a day, or a code
 *   from a closed list. A person's name is `actor.label`, a thing's name
 *   `subjectLabel`, a plan line's name `task.label` — never in `params`.
 * - **A kind is never removed nor changed.** A new wording, a new key: a new
 *   kind. A client ignores a kind it does not know (`isActivityKind`), so an
 *   older app keeps working when the API adds one.
 * - **A client ignores a field it does not know** on the event, its `actor`
 *   or its `task` (`knownActivity` copies only the known ones); **a key added
 *   to `params` makes a new kind**.
 */
export const ACTIVITY_KINDS = [
  'timesheet.validated',
  'timesheet.corrected',
  'task.done',
  'task.reopened',
  'quantity.recorded',
  'control.checked',
  'expense.recorded',
  'expense.cancelled',
  'consumption.recorded',
  'equipment.assigned',
  'equipment.released',
  'equipment.logged',
  'plan.edited',
  'delivery.received',
  'journal.noted',
  'measurement.submitted',
  'measurement.signed',
  'measurement.refused',
  'hse.reported',
  'safety_talk.held',
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** What a plan edit did; the line itself is `task`. */
export const PLAN_EDIT_ACTIONS = ['added', 'renamed', 'deleted', 'moved'] as const;
export type PlanEditAction = (typeof PLAN_EDIT_ACTIONS)[number];

/**
 * A safety talk's topic as the feed names it (docs/36 §7.1): its code, or
 * `other` for a topic in free text — the text itself never enters the feed.
 */
export const ACTIVITY_TALK_TOPICS = [...SAFETY_TALK_TOPICS, 'other'] as const;
export type ActivityTalkTopic = SafetyTalkTopic | 'other';

/** The expense types the feed names: never an advance (pay, docs/26 §1). */
export const ACTIVITY_EXPENSE_TYPES: readonly ExpenseType[] = Object.values(ExpenseType).filter((type) => type !== ExpenseType.ADVANCE);

/**
 * What one `params` value may be:
 * - `day`: `YYYY-MM-DD`, on the site's clock;
 * - `count`: a whole number, 0 or more;
 * - `quantity`: a number, 0 or more;
 * - `unit`: a unit's short code as kept on its material or contract line (`t`, `m3`, `ml`…), 12 characters at most;
 * - `reference`: a number the company gave (a purchase order's), 32 characters at most;
 * - `unit` and `reference` on one line, trimmed, without control characters,
 *   marks that turn text around or line separators (`PlainText`'s rule);
 * - a list: one of its codes.
 * Any of them may be `null` when the key says so (`nullable`).
 */
export type ActivityParamShape = 'day' | 'count' | 'quantity' | 'unit' | 'reference' | readonly string[];
export interface ActivityParamRule {
  shape: ActivityParamShape;
  nullable?: true;
}

/** Each kind's `params`, key by key — the only keys the API writes, the only ones the clients word. */
export const ACTIVITY_PARAMS = {
  'timesheet.validated': { date: { shape: 'day' }, present: { shape: 'count' }, absent: { shape: 'count' } },
  /** The worker is `subjectLabel`; never why, never the kind of absence. */
  'timesheet.corrected': { date: { shape: 'day' } },
  'task.done': {},
  /** Never why: it stays in the task's history. */
  'task.reopened': {},
  /** The contract line is `subjectLabel`. */
  'quantity.recorded': { quantity: { shape: 'quantity' }, unit: { shape: 'unit' }, pkStartM: { shape: 'quantity', nullable: true }, pkEndM: { shape: 'quantity', nullable: true } },
  /** A check has no name: no `subjectLabel`; never its comment. */
  'control.checked': { result: { shape: Object.values(ControlResult) }, photoCount: { shape: 'count' } },
  'expense.recorded': { type: { shape: ACTIVITY_EXPENSE_TYPES } },
  'expense.cancelled': { type: { shape: ACTIVITY_EXPENSE_TYPES } },
  /** The material is `subjectLabel`. */
  'consumption.recorded': { quantity: { shape: 'quantity' }, unit: { shape: 'unit' } },
  /** The machine is `subjectLabel`. */
  'equipment.assigned': { from: { shape: 'day' }, to: { shape: 'day', nullable: true } },
  'equipment.released': { date: { shape: 'day' } },
  /** Hours only: neither fuel nor note. */
  'equipment.logged': { date: { shape: 'day' }, hours: { shape: 'quantity' } },
  /** `start`/`end`: the line's dates after a move, else null. */
  'plan.edited': { action: { shape: PLAN_EDIT_ACTIONS }, start: { shape: 'day', nullable: true }, end: { shape: 'day', nullable: true } },
  /** The material is `subjectLabel`; never a price. */
  'delivery.received': { quantity: { shape: 'quantity' }, unit: { shape: 'unit' }, order: { shape: 'reference', nullable: true } },
  /** Never the note's text: who opens it reads it under `journal:read`. */
  'journal.noted': { date: { shape: 'day' } },
  'measurement.submitted': { number: { shape: 'count' }, periodEnd: { shape: 'day' } },
  /** Signed on paper: who recorded it is never named to an outside party (`activityForOutside`). */
  'measurement.signed': { number: { shape: 'count' }, mode: { shape: Object.values(SignatureMode) } },
  /** Never why. */
  'measurement.refused': { number: { shape: 'count' } },
  /**
   * A safety report (docs/36 §5.3, §7.1): its kind only — never a severity, a
   * victim, a description or a photo. No subject: `subjectLabel` always null,
   * a CHECK of the base keeps it so.
   */
  'hse.reported': { kind: { shape: Object.values(HseEventKind) } },
  /** A safety talk held: the topic's code, `other` for a free text — never the participants, never the notes. */
  'safety_talk.held': { topic: { shape: ACTIVITY_TALK_TOPICS } },
} as const satisfies Record<ActivityKind, Record<string, ActivityParamRule>>;

type ValueOf<R> = R extends { shape: 'day' | 'unit' | 'reference' } ? string : R extends { shape: 'count' | 'quantity' } ? number : R extends { shape: readonly (infer C)[] } ? C : never;
type ParamValue<R> = R extends { nullable: true } ? ValueOf<R> | null : ValueOf<R>;

/** Each kind's `params`, typed: a client words them, checked when it compiles. */
export type ActivityParams = { [K in ActivityKind]: { [P in keyof (typeof ACTIVITY_PARAMS)[K]]: ParamValue<(typeof ACTIVITY_PARAMS)[K][P]> } };

/** What `subjectLabel` names, kind by kind: null when the kind has no subject (and `subjectLabel` is then null). */
export type ActivitySubject = 'worker' | 'material' | 'machine' | 'contractLine';
export const ACTIVITY_SUBJECT: Readonly<Record<ActivityKind, ActivitySubject | null>> = {
  'timesheet.validated': null,
  'timesheet.corrected': 'worker',
  'task.done': null,
  'task.reopened': null,
  'quantity.recorded': 'contractLine',
  'control.checked': null,
  'expense.recorded': null,
  'expense.cancelled': null,
  'consumption.recorded': 'material',
  'equipment.assigned': 'machine',
  'equipment.released': 'machine',
  'equipment.logged': 'machine',
  'plan.edited': null,
  'delivery.received': 'material',
  'journal.noted': null,
  'measurement.submitted': null,
  'measurement.signed': null,
  'measurement.refused': null,
  'hse.reported': null,
  'safety_talk.held': null,
};

/**
 * The subjects an outside party may read the name of: none today — never a
 * worker, a material or a machine; a contract line's only with
 * `quantity.recorded`, which they do not see. A check has no name: its
 * result, and a free comment that never goes into the feed.
 */
export const ACTIVITY_OUTSIDE_SUBJECTS: readonly ActivitySubject[] = [];

/**
 * What an outside party (owner's, engineer's, inspector's access) reads: the
 * progress, the plan and the statements — the same list whatever their rights.
 * `control.checked` among them is provisional (docs/26 §1). Never
 * `quantity.recorded`: added up, the site's own measured quantities — what a
 * statement hides from them (`forOutsideParty`) — and the contract's labels,
 * read under `contract:read` (provisional decision, security review).
 */
export const ACTIVITY_OUTSIDE_KINDS: readonly ActivityKind[] = [
  'task.done',
  'task.reopened',
  'control.checked',
  'plan.edited',
  'measurement.submitted',
  'measurement.signed',
  'measurement.refused',
];

/**
 * The permission that opens each kind's source on the worksite: `subjectId`
 * is sent only with it. Without it the item shows, with no link — never
 * removed. A check and a consumption are read under `worksite:read`, as their routes.
 * A safety report and a safety talk show to every reader of the feed
 * (`worksite:read`, docs/36 §5.3), worded from their params alone; their
 * source opens only under `hse:read` — the report's route answers 404 to
 * anyone else but its author.
 */
export const ACTIVITY_OPEN: Readonly<Record<ActivityKind, Permission>> = {
  'timesheet.validated': Permission.TIMESHEET_READ,
  'timesheet.corrected': Permission.TIMESHEET_READ,
  'task.done': Permission.PLAN_READ,
  'task.reopened': Permission.PLAN_READ,
  'quantity.recorded': Permission.CONTRACT_READ,
  'control.checked': Permission.WORKSITE_READ,
  'expense.recorded': Permission.EXPENSE_READ,
  'expense.cancelled': Permission.EXPENSE_READ,
  'consumption.recorded': Permission.WORKSITE_READ,
  'equipment.assigned': Permission.EQUIPMENT_READ,
  'equipment.released': Permission.EQUIPMENT_READ,
  'equipment.logged': Permission.EQUIPMENT_READ,
  'plan.edited': Permission.PLAN_READ,
  'delivery.received': Permission.PURCHASE_READ,
  'journal.noted': Permission.JOURNAL_READ,
  'measurement.submitted': Permission.MEASUREMENT_READ,
  'measurement.signed': Permission.MEASUREMENT_READ,
  'measurement.refused': Permission.MEASUREMENT_READ,
  'hse.reported': Permission.HSE_READ,
  'safety_talk.held': Permission.HSE_READ,
};

interface ActivityItemBase {
  id: string;
  /** ISO instant; the client shows it on the site's clock. */
  occurredAt: string;
  /** Who did it, named as then. Null for what nobody signed (a reprise) — and for an outside reader, unless it is themself. */
  actor: { id: string; label: string } | null;
  /** The plan line it is about, named as then. */
  task: { id: string; label: string } | null;
  /** The thing it is about, named as then from its list (material, machine, check, contract line, worker); null when none. */
  subjectLabel: string | null;
  /** The source, to open it: null unless the reader holds `ACTIVITY_OPEN[kind]` on the worksite and the source still exists. */
  subjectId: string | null;
}

/** One event, its `params` typed by its kind. */
export type ActivityItemOf<K extends ActivityKind> = ActivityItemBase & { kind: K; params: ActivityParams[K] };
export type IActivityItem = { [K in ActivityKind]: ActivityItemOf<K> }[ActivityKind];

/** One event as it arrives: a kind this client may not know yet — filtered by `knownActivity`. */
export type IActivityItemReceived = ActivityItemBase & { kind: string; params: Readonly<Record<string, string | number | null>> };

/** `GET /worksites/:id/activity?cursor=&limit=`, newest first. */
export interface IActivityPage {
  items: IActivityItemReceived[];
  /** Opaque; null at the end. Stays valid when newer events come: the pages go back in time. */
  nextCursor: string | null;
  /** `YYYY-MM-DD`: the day the feed began for this worksite — « suivie depuis le … ». */
  trackedSince: string;
}

export const ACTIVITY_PAGE = { defaultLimit: 20, maxLimit: 50 } as const;

export const ACTIVITY_ERRORS = {
  /** 400: `limit` not a whole number in 1…`ACTIVITY_PAGE.maxLimit`. */
  invalid: 'form.errors.invalid',
  /** 400: a cursor not made by the API. */
  invalidCursor: 'activity.errors.invalidCursor',
} as const;
