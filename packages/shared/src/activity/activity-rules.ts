import {
  ACTIVITY_KINDS,
  ACTIVITY_OUTSIDE_KINDS,
  ACTIVITY_OUTSIDE_SUBJECTS,
  ACTIVITY_PARAMS,
  ACTIVITY_SUBJECT,
  type ActivityKind,
  type ActivityParamRule,
  type IActivityItem,
  type IActivityItemReceived,
} from '../interfaces/activity.interface';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UNIT_MAX = 12;
const REFERENCE_MAX = 32;

export function isActivityKind(kind: unknown): kind is ActivityKind {
  return typeof kind === 'string' && (ACTIVITY_KINDS as readonly string[]).includes(kind);
}

function fits(rule: ActivityParamRule, value: unknown): boolean {
  if (value === null) {
    return rule.nullable === true;
  }
  if (typeof rule.shape !== 'string') {
    return typeof value === 'string' && rule.shape.includes(value);
  }
  switch (rule.shape) {
    case 'day':
      return typeof value === 'string' && DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
    case 'count':
      return Number.isSafeInteger(value) && (value as number) >= 0;
    case 'quantity':
      return typeof value === 'number' && Number.isFinite(value) && value >= 0;
    case 'unit':
      return typeof value === 'string' && value.trim().length > 0 && value.length <= UNIT_MAX;
    case 'reference':
      return typeof value === 'string' && value.trim().length > 0 && value.length <= REFERENCE_MAX;
  }
}

/**
 * What is wrong with an event's `params` for its kind: a key missing, a key
 * not listed, a value of the wrong shape. Empty when it is as the contract
 * says — the API's one writing port refuses otherwise.
 */
export function activityParamsProblems(kind: ActivityKind, params: unknown): string[] {
  if (params === null || typeof params !== 'object' || Array.isArray(params)) {
    return ['params'];
  }
  const rules: Record<string, ActivityParamRule> = ACTIVITY_PARAMS[kind];
  const given = params as Record<string, unknown>;
  return [
    ...Object.keys(rules).filter((key) => !(key in given) || !fits(rules[key]!, given[key])),
    ...Object.keys(given).filter((key) => !(key in rules)),
  ];
}

/** An event as received, when this client knows its kind and its `params` are as listed; else null — skipped, never shown half. */
export function knownActivity(item: IActivityItemReceived): IActivityItem | null {
  return isActivityKind(item.kind) && activityParamsProblems(item.kind, item.params).length === 0 ? (item as IActivityItem) : null;
}

/**
 * An event as an outside party reads it, or null when they do not see its
 * kind. Built field by field: a field added later stays hidden until listed
 * here. Who acted is the company's (an employee's name, whoever recorded a
 * paper signature) — shown only when it is the reader themself. The
 * subject's name only for a contract line or a check (`ACTIVITY_OUTSIDE_SUBJECTS`).
 * No link (provisional decision, docs/26 §4).
 */
function outsideSubject(kind: ActivityKind): boolean {
  const subject = ACTIVITY_SUBJECT[kind];
  return subject !== null && ACTIVITY_OUTSIDE_SUBJECTS.includes(subject);
}

export function activityForOutside(item: IActivityItem, readerId: string): IActivityItem | null {
  if (!ACTIVITY_OUTSIDE_KINDS.includes(item.kind)) {
    return null;
  }
  return {
    id: item.id,
    kind: item.kind,
    occurredAt: item.occurredAt,
    actor: item.actor !== null && item.actor.id === readerId ? item.actor : null,
    task: item.task,
    subjectLabel: outsideSubject(item.kind) ? item.subjectLabel : null,
    subjectId: null,
    params: item.params,
  } as IActivityItem;
}
