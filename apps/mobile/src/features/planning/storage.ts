import { ControlResult, TASK_LINK_LAG_MAX, TASK_LINK_LAG_MIN, TASK_LINKS_MAX, type ITaskLink, type IWorksitePlan, type IWorksiteTask } from '@chantia/shared';
import { forget, keep, read } from '@/shared/offline/device-store';
import { SHELVES } from '@/shared/offline/kept-under-rights';
import type { Plan, PlanLine, PlanLink } from './model/planning';
import { PLAN_LINKS_READY } from './links-ready';

/**
 * The planning kept on the phone, by account and worksite, seven days at most
 * (docs/24 §4): labels, dates, progress — and whether it comes from the
 * quantities — and of a control's last check only
 * its result and day — not its comment, not who made it. With the links open
 * (docs/33), the actual dates and the links too: ids and days, nothing more.
 */
const name = (worksiteId: string) => `${SHELVES.plan}${worksiteId}`;

const FIELDS = new Set(['id', 'level', 'label', 'isControl', 'plannedStart', 'plannedEnd', 'progress', 'progressFromQuantities', 'progressBy', 'measure', 'completionId', 'doneAt', 'lastCheck', 'actualStart', 'actualEnd', 'children']);
const LINK_FIELDS = new Set(['predecessorId', 'successorId', 'lagDays']);
const PLAN_FIELDS = new Set(['lines', 'links']);
const CHECK_FIELDS = new Set(['result', 'checkedAt']);
const MEASURE_FIELDS = new Set(['planned', 'done', 'unit']);
const figure = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
/** Quantities and a unit as the schedule writes it — nothing else, never a price. */
const measureOrNull = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => MEASURE_FIELDS.has(key)) &&
    figure((value as Record<string, unknown>).planned) &&
    figure((value as Record<string, unknown>).done) &&
    typeof (value as Record<string, unknown>).unit === 'string' &&
    ((value as Record<string, unknown>).unit as string).length <= 20);
const RESULTS = new Set<string>(Object.values(ControlResult));
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const BY = new Set<string>(['quantities', 'done', 'control', 'children', 'requalify']);
const ID = /^[A-Za-z0-9-]{1,64}$/;
const idOrNull = (value: unknown) => value === undefined || value === null || (typeof value === 'string' && ID.test(value));
const instantOrNull = (value: unknown) => value === undefined || value === null || (typeof value === 'string' && !Number.isNaN(Date.parse(value)));
const dayOrNull = (value: unknown) => value === null || (typeof value === 'string' && DAY.test(value));
const only = (value: Record<string, unknown>, allowed: ReadonlySet<string>) => Object.keys(value).every((key) => allowed.has(key));
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A line read back from the phone, as this app writes it: a field more — an amount one day — and it is not shown. */
export function isKeptLine(value: unknown, depth = 0): value is PlanLine {
  if (!isRecord(value) || !only(value, FIELDS) || depth > 3) {
    return false;
  }
  const check = value.lastCheck;
  return (
    typeof value.id === 'string' &&
    typeof value.level === 'string' &&
    typeof value.label === 'string' &&
    typeof value.isControl === 'boolean' &&
    dayOrNull(value.plannedStart) &&
    dayOrNull(value.plannedEnd) &&
    typeof value.progress === 'number' &&
    value.progress >= 0 &&
    value.progress <= 100 &&
    (value.progressFromQuantities === undefined || value.progressFromQuantities === true) &&
    (value.progressBy === undefined || (typeof value.progressBy === 'string' && BY.has(value.progressBy))) &&
    measureOrNull(value.measure) &&
    idOrNull(value.completionId) &&
    instantOrNull(value.doneAt) &&
    (value.actualStart === undefined || dayOrNull(value.actualStart)) &&
    (value.actualEnd === undefined || dayOrNull(value.actualEnd)) &&
    (check === undefined ||
      check === null ||
      (isRecord(check) && only(check, CHECK_FIELDS) && typeof check.result === 'string' && RESULTS.has(check.result) && typeof check.checkedAt === 'string')) &&
    Array.isArray(value.children) &&
    value.children.every((child) => isKeptLine(child, depth + 1))
  );
}

/** Only the listed fields: what the API adds one day is not kept by accident. */
export const keptLine = (task: IWorksiteTask | PlanLine): PlanLine => ({
  id: task.id,
  level: task.level,
  label: task.label,
  isControl: task.isControl,
  plannedStart: task.plannedStart,
  plannedEnd: task.plannedEnd,
  progress: task.progress,
  ...(task.progressFromQuantities === true ? { progressFromQuantities: true } : {}),
  ...(task.progressBy === undefined ? {} : { progressBy: task.progressBy }),
  ...(task.measure === undefined ? {} : { measure: task.measure === null ? null : { planned: task.measure.planned, done: task.measure.done, unit: task.measure.unit } }),
  ...(task.completionId === undefined ? {} : { completionId: task.completionId }),
  ...(task.doneAt === undefined ? {} : { doneAt: task.doneAt }),
  ...(task.lastCheck === undefined ? {} : { lastCheck: task.lastCheck === null ? null : { result: task.lastCheck.result, checkedAt: task.lastCheck.checkedAt } }),
  ...(PLAN_LINKS_READY && task.actualStart !== undefined ? { actualStart: task.actualStart } : {}),
  ...(PLAN_LINKS_READY && task.actualEnd !== undefined ? { actualEnd: task.actualEnd } : {}),
  children: task.children.map(keptLine),
});

/** A link read back from the phone, as this app writes it: two ids and a lag within the API's bounds. */
export function isKeptLink(value: unknown): value is PlanLink {
  return (
    isRecord(value) &&
    only(value, LINK_FIELDS) &&
    typeof value.predecessorId === 'string' &&
    ID.test(value.predecessorId) &&
    typeof value.successorId === 'string' &&
    ID.test(value.successorId) &&
    Number.isInteger(value.lagDays) &&
    (value.lagDays as number) >= TASK_LINK_LAG_MIN &&
    (value.lagDays as number) <= TASK_LINK_LAG_MAX
  );
}

const keptLink = (link: ITaskLink | PlanLink): PlanLink => ({ predecessorId: link.predecessorId, successorId: link.successorId, lagDays: link.lagDays });

/** The planning as the screens read it: the links only once open (docs/33), none from an API that does not send them. */
export const planOf = (plan: IWorksitePlan): Plan => ({
  lines: plan.tasks.map(keptLine),
  links: PLAN_LINKS_READY ? (plan.links ?? []).slice(0, TASK_LINKS_MAX).map(keptLink) : [],
});

export const keepPlan = (accountId: string, worksiteId: string, plan: IWorksitePlan) => keep(accountId, name(worksiteId), planOf(plan));

/**
 * The planning kept: `{ lines, links }`, or the bare lines an older version
 * kept (seven days at most), read with no link. Anything else is not shown.
 */
export async function readPlan(accountId: string, worksiteId: string): Promise<{ value: Plan; savedAt: number } | null> {
  const stored = await read<unknown>(accountId, name(worksiteId));
  if (!stored) {
    return null;
  }
  const kept = stored.value;
  const lines = Array.isArray(kept) ? kept : isRecord(kept) && only(kept, PLAN_FIELDS) ? kept.lines : null;
  const links = isRecord(kept) && !Array.isArray(kept) ? kept.links : [];
  return Array.isArray(lines) &&
    lines.every((line) => isKeptLine(line)) &&
    Array.isArray(links) &&
    links.length <= TASK_LINKS_MAX &&
    links.every(isKeptLink)
    ? { savedAt: stored.savedAt, value: { lines: lines as PlanLine[], links: PLAN_LINKS_READY ? (links as PlanLink[]) : [] } }
    : null;
}

/** Taken out of reach (404, 403): what was kept of it goes too — never shown as « hors réseau ». */
export const forgetPlan = (accountId: string, worksiteId: string) => forget(accountId, name(worksiteId));
