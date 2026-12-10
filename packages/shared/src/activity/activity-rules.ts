import {
  ACTIVITY_KINDS,
  ACTIVITY_OUTSIDE_KINDS,
  ACTIVITY_OUTSIDE_SUBJECTS,
  ACTIVITY_PARAMS,
  ACTIVITY_SUBJECT,
  type ActivityItemOf,
  type ActivityKind,
  type ActivityParamRule,
  type ActivityParams,
  type IActivityItem,
  type IActivityItemReceived,
} from '../interfaces/activity.interface';
import { LINE_SEPARATORS, TEXT_DIRECTION_MARKS } from '../text/clean-text';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** An instant as the API writes it: ISO 8601, to the second at least, with its offset. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;
const UNIT_MAX = 12;
const REFERENCE_MAX = 32;
/** What `PlainText` refuses: a control character, a mark that turns text around, a line separator. */
const NOT_PLAIN = new RegExp(String.raw`[\p{Cc}` + TEXT_DIRECTION_MARKS + LINE_SEPARATORS + ']', 'u');

const own = (object: object, key: string): boolean => Object.hasOwn(object, key);

export function isActivityKind(kind: unknown): kind is ActivityKind {
  return typeof kind === 'string' && (ACTIVITY_KINDS as readonly string[]).includes(kind);
}

/** A short code on one line: trimmed, not empty, at most `max`, nothing `PlainText` refuses. */
const shortCode = (value: unknown, max: number): boolean =>
  typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value && !NOT_PLAIN.test(value);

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
      return shortCode(value, UNIT_MAX);
    case 'reference':
      return shortCode(value, REFERENCE_MAX);
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * What is wrong with an event's `params` for its kind: a key missing, a key
 * not listed, a value of the wrong shape. Empty when it is as the contract
 * says — the API's one writing port refuses otherwise. Own keys only: a
 * `constructor` or `__proto__` out of `JSON.parse` is a key not listed.
 */
export function activityParamsProblems(kind: ActivityKind, params: unknown): string[] {
  if (!isPlainObject(params)) {
    return ['params'];
  }
  const rules: Record<string, ActivityParamRule> = ACTIVITY_PARAMS[kind];
  return [
    ...Object.keys(rules).filter((key) => !own(params, key) || !fits(rules[key]!, params[key])),
    ...Object.keys(params).filter((key) => !own(rules, key)),
  ];
}

const isNamed = (value: unknown): value is { id: string; label: string } | null =>
  value === null || (isPlainObject(value) && typeof value.id === 'string' && typeof value.label === 'string');
const stringOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string';

/**
 * An event as received, rebuilt from the fields this client knows — or null
 * when its kind is unknown, a known field is of the wrong type, or its
 * `params` are not as listed: skipped, never shown half. A field the client
 * does not know, on the event, its actor or its plan line, is left out:
 * never copied, never shown — an API that adds one breaks no installed app.
 * A key added to `params` is a new kind, so `params` stay strict.
 */
export function knownActivity(item: IActivityItemReceived): IActivityItem | null {
  const raw: unknown = item;
  if (!isPlainObject(raw)) {
    return null;
  }
  const { id, kind, occurredAt, actor, task, subjectLabel, subjectId, params } = raw;
  const well =
    typeof id === 'string' &&
    typeof occurredAt === 'string' &&
    INSTANT.test(occurredAt) &&
    !Number.isNaN(Date.parse(occurredAt)) &&
    isNamed(actor) &&
    isNamed(task) &&
    stringOrNull(subjectLabel) &&
    stringOrNull(subjectId) &&
    isActivityKind(kind) &&
    activityParamsProblems(kind, params).length === 0;
  if (!well) {
    return null;
  }
  return rebuilt<ActivityKind>({ id, kind, occurredAt, actor, task, subjectLabel, subjectId, params: params as ActivityParams[ActivityKind] }) as IActivityItem;
}

/** A kind's `params` rebuilt from its listed keys alone. */
function listedParams<K extends ActivityKind>(kind: K, params: ActivityParams[K]): ActivityParams[K] {
  const given = params as Record<string, unknown>;
  return Object.fromEntries(Object.keys(ACTIVITY_PARAMS[kind]).filter((key) => own(given, key)).map((key) => [key, given[key]])) as ActivityParams[K];
}

const named = (value: { id: string; label: string } | null) => (value === null ? null : { id: value.id, label: value.label });

function outsideSubject(kind: ActivityKind): boolean {
  const subject = ACTIVITY_SUBJECT[kind];
  return subject !== null && ACTIVITY_OUTSIDE_SUBJECTS.includes(subject);
}

/** Field by field, typed by its kind: a field added to the item does not compile here until decided. */
function rebuilt<K extends ActivityKind>(item: ActivityItemOf<K>): ActivityItemOf<K> {
  return {
    id: item.id,
    kind: item.kind,
    occurredAt: item.occurredAt,
    actor: named(item.actor),
    task: named(item.task),
    subjectLabel: item.subjectLabel,
    subjectId: item.subjectId,
    params: listedParams(item.kind, item.params),
  };
}

/** Field by field, typed by its kind: a field added to the item does not compile here until decided. */
function outsideOf<K extends ActivityKind>(item: ActivityItemOf<K>, readerId: string): ActivityItemOf<K> {
  return {
    id: item.id,
    kind: item.kind,
    occurredAt: item.occurredAt,
    actor: item.actor !== null && item.actor.id === readerId ? named(item.actor) : null,
    task: named(item.task),
    subjectLabel: outsideSubject(item.kind) ? item.subjectLabel : null,
    subjectId: null,
    params: listedParams(item.kind, item.params),
  };
}

/**
 * An event as an outside party reads it, or null when they do not see its
 * kind. Built field by field: a field added later stays hidden until listed
 * here. Who acted is the company's (an employee's name, whoever recorded a
 * paper signature) — shown only when it is the reader themself. The
 * subject's name only for a contract line or a check (`ACTIVITY_OUTSIDE_SUBJECTS`).
 * No link (provisional decision, docs/26 §4).
 */
export function activityForOutside(item: IActivityItem, readerId: string): IActivityItem | null {
  return ACTIVITY_OUTSIDE_KINDS.includes(item.kind) ? (outsideOf<ActivityKind>(item, readerId) as IActivityItem) : null;
}
