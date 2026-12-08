import { ApiError, CONTRACT_QUANTITY_MAX, parsePk, type IRecordQuantity } from '@chantia/shared';
import { parseQuantity } from '@/features/deliveries/model/delivery';
import { NetworkError } from '@/shared/api/http-client';

export interface QuantityForm {
  doneOn: string;
  quantity: string;
  pkStart: string;
  pkEnd: string;
  note: string;
}

export type QuantityProblem = 'quantity' | 'pk' | 'pkBothEnds' | 'pkOrder';

/**
 * What is sent, checked as the API will: a quantity above zero with three
 * decimals at most, a stretch with both ends or neither, its end not before
 * its start (`1+200` as the site writes it). A problem, rather than a request the
 * API would refuse.
 */
export function entryOf(form: QuantityForm): { entry: IRecordQuantity } | { problem: QuantityProblem } {
  const quantity = parseQuantity(form.quantity);
  if (quantity === null || quantity > CONTRACT_QUANTITY_MAX) {
    return { problem: 'quantity' };
  }
  const startTyped = form.pkStart.trim();
  const endTyped = form.pkEnd.trim();
  if (Boolean(startTyped) !== Boolean(endTyped)) {
    return { problem: 'pkBothEnds' };
  }
  const pkStartM = startTyped ? parsePk(startTyped) : null;
  const pkEndM = endTyped ? parsePk(endTyped) : null;
  if ((startTyped && pkStartM === null) || (endTyped && pkEndM === null)) {
    return { problem: 'pk' };
  }
  // The same PK at both ends is a point on the road — a culvert, a sign: the API takes it.
  if (pkStartM !== null && pkEndM !== null && pkEndM < pkStartM) {
    return { problem: 'pkOrder' };
  }
  const note = form.note.trim();
  return { entry: { doneOn: form.doneOn, quantity, pkStartM, pkEndM, note: note || null } };
}

const KNOWN = ['dayInFuture', 'dayTooEarly', 'worksiteCompleted', 'pkBothEnds', 'pkOrder'] as const;
export type QuantityError = (typeof KNOWN)[number] | 'notYours' | 'invalid' | 'offline' | 'failed';

/** The API's refusal, in the phone's words: by its code, else by its status. */
export function quantityError(error: unknown): QuantityError {
  if (error instanceof NetworkError) {
    // Past the timeout, the API may have taken it: « perhaps recorded », never « nothing sent ».
    return error.timedOut ? 'failed' : 'offline';
  }
  if (!(error instanceof ApiError)) {
    return 'failed';
  }
  const codes = (error.fields ?? []).map((field) => field.code);
  const known = KNOWN.find((key) => codes.includes(`form.errors.${key}`));
  if (known) {
    return known;
  }
  if (error.status === 403 || error.status === 404) {
    return 'notYours';
  }
  return error.status === 400 ? 'invalid' : 'failed';
}

/** « 2026-12-01 » → « 2026-11-30 »: a calendar day, whatever the phone's zone. */
export function dayBefore(day: string): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** A chapter of the schedule and the task's items under it, `null`: those without one. */
export interface ChapterGroup<T> {
  section: { id: string; number: string | null; label: string; position: number } | null;
  items: T[];
}

/**
 * A task's items by chapter (docs/28), the chapters in the schedule's order and
 * those without one last; in each, the items as the API sends them — already in
 * the schedule's order. No chapter at all: one group, the list as it was.
 */
export function byChapter<T extends { section?: ChapterGroup<T>['section'] }>(items: readonly T[]): ChapterGroup<T>[] {
  const groups = new Map<string | null, ChapterGroup<T>>();
  for (const item of items) {
    const section = item.section ?? null;
    const key = section?.id ?? null;
    const group = groups.get(key) ?? { section, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => (a.section === null ? 1 : 0) - (b.section === null ? 1 : 0) || (a.section && b.section ? a.section.position - b.section.position : 0));
}
