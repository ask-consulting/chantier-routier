import type { IMyWorksite } from '@chantia/shared';
import type { Deadline } from './model/deadline';
import { keep, read } from '@/shared/offline/device-store';
import { LISTS, SHELVES } from '@/shared/offline/kept-under-rights';

/**
 * What the worksites screens keep on the phone: the worksite as « mes
 * chantiers » gives it — names, dates, progress, the planning's next steps.
 * It carries no amount: the costs are read online only, never kept.
 */
const LIST = LISTS.worksites;
const oneName = (id: string) => `${SHELVES.worksite}${id}`;
const deadlineName = (id: string) => `${SHELVES.deadline}${id}`;

const text = (value: unknown) => typeof value === 'string';
const textOrNull = (value: unknown) => value === null || typeof value === 'string';
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value);

/** A worksite read back from the phone, as this app writes it — anything else is not shown. */
export function isKeptWorksite(value: unknown): value is IMyWorksite {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const w = value as Record<string, unknown>;
  return (
    text(w.id) &&
    text(w.code) &&
    text(w.name) &&
    textOrNull(w.client) &&
    textOrNull(w.plannedStartDate) &&
    textOrNull(w.plannedEndDate) &&
    (w.health === 'late' || w.health === 'control' || w.health === 'ok') &&
    number(w.progress) &&
    number(w.plannedProgress) &&
    number(w.delayDays) &&
    number(w.memberCount) &&
    Array.isArray(w.phases) &&
    w.phases.every((phase: unknown) => typeof phase === 'object' && phase !== null && text((phase as Record<string, unknown>).label) && number((phase as Record<string, unknown>).progress)) &&
    Array.isArray(w.nextSteps) &&
    w.nextSteps.every((step: unknown) => typeof step === 'object' && step !== null && text((step as Record<string, unknown>).label))
  );
}

/** Only what the type says: a field the API adds one day is not kept by accident. */
export const kept = (w: IMyWorksite): IMyWorksite => ({
  id: w.id,
  code: w.code,
  name: w.name,
  client: w.client,
  plannedStartDate: w.plannedStartDate,
  plannedEndDate: w.plannedEndDate,
  health: w.health,
  progress: w.progress,
  plannedProgress: w.plannedProgress,
  delayDays: w.delayDays,
  phases: w.phases.map(({ label, plannedStart, plannedEnd, progress }) => ({ label, plannedStart, plannedEnd, progress })),
  nextSteps: w.nextSteps.map(({ label, plannedStart, isControl }) => ({ label, plannedStart, isControl })),
  memberCount: w.memberCount,
});

export const keepWorksiteList = (accountId: string, list: readonly IMyWorksite[]) => keep(accountId, LIST, list.map(kept));
export const keepWorksite = (accountId: string, worksite: IMyWorksite) => keep(accountId, oneName(worksite.id), kept(worksite));

export async function readWorksiteList(accountId: string) {
  const stored = await read<unknown>(accountId, LIST);
  return stored && Array.isArray(stored.value) ? { savedAt: stored.savedAt, value: stored.value.filter(isKeptWorksite) } : null;
}

export async function readWorksite(accountId: string, id: string) {
  const stored = await read<unknown>(accountId, oneName(id));
  return stored && isKeptWorksite(stored.value) && stored.value.id === id ? { savedAt: stored.savedAt, value: stored.value } : null;
}

const DEADLINE_FIELDS = 'contractualEndDate,durationDays,orderToStartDate';
const dayOrNull = (value: unknown) => value === null || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value));
const daysOrNull = (value: unknown) => value === null || (Number.isInteger(value) && (value as number) > 0);

/**
 * The market's time to complete, as this app writes it: its three facts and
 * nothing else — a field more (an amount slipped in) and it is not shown.
 * `null` is kept too: the worksite has no market sheet, said as nothing.
 */
export function isKeptDeadline(value: unknown): value is Deadline | null {
  if (value === null) {
    return true;
  }
  if (typeof value !== 'object') {
    return false;
  }
  const d = value as Record<string, unknown>;
  return Object.keys(d).sort().join(',') === DEADLINE_FIELDS && daysOrNull(d.durationDays) && dayOrNull(d.orderToStartDate) && dayOrNull(d.contractualEndDate);
}

export const keepDeadline = (accountId: string, id: string, deadline: Deadline | null) => keep(accountId, deadlineName(id), deadline);

export async function readDeadline(accountId: string, id: string) {
  const stored = await read<unknown>(accountId, deadlineName(id));
  return stored && isKeptDeadline(stored.value) ? { savedAt: stored.savedAt, value: stored.value } : null;
}
