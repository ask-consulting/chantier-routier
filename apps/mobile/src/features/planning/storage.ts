import { ControlResult, type IWorksitePlan, type IWorksiteTask } from '@chantia/shared';
import { forget, keep, read } from '@/shared/offline/device-store';
import type { PlanLine } from './model/planning';

/**
 * The planning kept on the phone, by account and worksite, seven days at most
 * (docs/24 §4): labels, dates, progress — and whether it comes from the
 * quantities — and of a control's last check only
 * its result and day — not its comment, not who made it.
 */
const name = (worksiteId: string) => `planning.${worksiteId}`;

const FIELDS = new Set(['id', 'level', 'label', 'isControl', 'plannedStart', 'plannedEnd', 'progress', 'progressFromQuantities', 'progressBy', 'measure', 'completionId', 'doneAt', 'lastCheck', 'children']);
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
  children: task.children.map(keptLine),
});

export const keepPlan = (accountId: string, worksiteId: string, plan: IWorksitePlan) => keep(accountId, name(worksiteId), plan.tasks.map(keptLine));

export async function readPlan(accountId: string, worksiteId: string): Promise<{ value: PlanLine[]; savedAt: number } | null> {
  const stored = await read<unknown>(accountId, name(worksiteId));
  return stored && Array.isArray(stored.value) && stored.value.every((line) => isKeptLine(line)) ? { savedAt: stored.savedAt, value: stored.value as PlanLine[] } : null;
}

/** Taken out of reach (404, 403): what was kept of it goes too — never shown as « hors réseau ». */
export const forgetPlan = (accountId: string, worksiteId: string) => forget(accountId, name(worksiteId));
