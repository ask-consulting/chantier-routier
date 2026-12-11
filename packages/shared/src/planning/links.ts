import { taskForecast } from '../costs/cost-rules';
import type { ITaskLink } from '../interfaces/worksite-plan.interface';

/*
 * Dependencies and the delay that travels along them (docs/33 §3.4, §3.5): one
 * pure computation for the API, the web and the phone. Calendar days, no
 * working calendar (docs/33 §6). The planned dates are never moved: what is
 * worked out here is a forecast, shown beside them.
 */

const DAY_MS = 86_400_000;
const time = (day: string): number => Date.parse(`${day}T00:00:00.000Z`);
const addDays = (day: string, days: number): string => new Date(time(day) + days * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string): number => Math.round((time(to) - time(from)) / DAY_MS);
const later = (a: string, b: string): string => (a > b ? a : b);

/** Counts what a computation walked — lines and links — for a cost test (docs/33 §8, 7). */
export interface WorkCounter {
  steps: number;
}

/**
 * Whether linking `predecessorId` → `successorId` would close a loop. `null`:
 * it would not. Otherwise the loop's line ids, from the predecessor round to it
 * again: `[A, B, …, A]` — the API names them (`ILinkCycleParams`). A line
 * linked to itself is the loop `[A, A]`.
 *
 * A walk from the successor along the links: each link looked at once, so at
 * most `TASK_LINKS_MAX` steps — counted in `work.steps`.
 */
export function linkMakesCycle(
  links: readonly Pick<ITaskLink, 'predecessorId' | 'successorId'>[],
  candidate: Pick<ITaskLink, 'predecessorId' | 'successorId'>,
  work: WorkCounter = { steps: 0 },
): string[] | null {
  const { predecessorId, successorId } = candidate;
  if (predecessorId === successorId) {
    return [predecessorId, predecessorId];
  }
  const next = new Map<string, string[]>();
  for (const link of links) {
    work.steps += 1;
    const out = next.get(link.predecessorId);
    if (out) {
      out.push(link.successorId);
    } else {
      next.set(link.predecessorId, [link.successorId]);
    }
  }
  // Breadth first from the successor: the shortest way back, for the shortest message.
  const cameFrom = new Map<string, string>([[successorId, predecessorId]]);
  const queue = [successorId];
  for (let at = 0; at < queue.length; at += 1) {
    const line = queue[at]!;
    for (const to of next.get(line) ?? []) {
      work.steps += 1;
      if (cameFrom.has(to)) {
        continue;
      }
      cameFrom.set(to, line);
      if (to === predecessorId) {
        const loop = [predecessorId];
        for (let back = line; back !== predecessorId; back = cameFrom.get(back)!) {
          loop.push(back);
        }
        loop.push(predecessorId);
        // Walked backwards: A ← … ← B ← A. Read forwards.
        return loop.reverse();
      }
      queue.push(to);
    }
  }
  return null;
}

/** The labels of a loop for `ILinkCycleParams`: the first `max`, then `truncated`. */
export function cyclePathParams(labels: readonly string[], max: number): { path: string[]; truncated?: true } {
  return labels.length > max ? { path: labels.slice(0, max), truncated: true } : { path: [...labels] };
}

/** What the schedule reads of a lowest line. */
export interface ScheduleLine {
  id: string;
  plannedStart: string | null;
  plannedEnd: string | null;
  /** 0–100. */
  progress: number;
  actualStart?: string | null;
  actualEnd?: string | null;
}

/** A lowest line, dated on both ends: the only ones the schedule moves (docs/33 §3.4). */
export interface ExpectedLine {
  expectedStart: string;
  expectedEnd: string;
  /** Expected end − planned end, in days; never negative. */
  slipDays: number;
  /** Days it may slip without moving the worksite's expected end; never negative. */
  totalFloat: number;
  /** Not finished, and no float: it drives the end. */
  critical: boolean;
  /** Not started, and pushed past its planned dates by this predecessor; `null` otherwise. */
  pushedBy: string | null;
  state: 'finished' | 'started' | 'notStarted';
}

export interface ExpectedSchedule {
  /** By line id; lines without both planned dates are absent — none is invented. */
  lines: Map<string, ExpectedLine>;
  /** The latest expected end; `null` without a dated line. */
  end: string | null;
}

const isDated = (line: ScheduleLine): line is ScheduleLine & { plannedStart: string; plannedEnd: string } =>
  line.plannedStart !== null && line.plannedEnd !== null;

/**
 * The expected dates of the lowest lines, the delay carried along the links
 * (docs/33 §3.4):
 *
 * - **finished** (100 %, or an actual end): its actual dates, the planned ones
 *   in their absence;
 * - **started** (an actual start, or some progress): from its actual start;
 *   its end at the current pace (`taskForecast`), never before today;
 * - **not started**: the latest of its planned start, today if that passed,
 *   and each predecessor's expected end + 1 + lag — its planned length kept.
 *
 * Then backwards, the float of each line against the worksite's expected end.
 * Lines without both planned dates stay out, and their links carry nothing.
 * Links that would loop (never written, but read defensively) carry nothing
 * either: those lines keep their own dates. Each line and each link is walked
 * a bounded number of times, counted in `work.steps`.
 */
export function expectedSchedule(
  lines: readonly ScheduleLine[],
  links: readonly Pick<ITaskLink, 'predecessorId' | 'successorId' | 'lagDays'>[],
  today: string,
  work: WorkCounter = { steps: 0 },
): ExpectedSchedule {
  const dated = new Map(lines.filter(isDated).map((line) => [line.id, line]));
  const usable = links.filter((link) => dated.has(link.predecessorId) && dated.has(link.successorId) && link.predecessorId !== link.successorId);

  const into = new Map<string, typeof usable>();
  const outOf = new Map<string, typeof usable>();
  const waiting = new Map<string, number>();
  for (const id of dated.keys()) {
    waiting.set(id, 0);
  }
  for (const link of usable) {
    work.steps += 1;
    (into.get(link.successorId) ?? into.set(link.successorId, []).get(link.successorId)!).push(link);
    (outOf.get(link.predecessorId) ?? outOf.set(link.predecessorId, []).get(link.predecessorId)!).push(link);
    waiting.set(link.successorId, waiting.get(link.successorId)! + 1);
  }

  // Topological order (Kahn), stable in the lines' own order.
  const order: string[] = [];
  const ready = [...dated.keys()].filter((id) => waiting.get(id) === 0);
  for (let at = 0; at < ready.length; at += 1) {
    const id = ready[at]!;
    work.steps += 1;
    order.push(id);
    for (const link of outOf.get(id) ?? []) {
      work.steps += 1;
      const left = waiting.get(link.successorId)! - 1;
      waiting.set(link.successorId, left);
      if (left === 0) {
        ready.push(link.successorId);
      }
    }
  }
  // In a loop: never reached — placed last, its looping links ignored.
  const placed = new Set(order);
  const inLoop = new Set([...dated.keys()].filter((id) => !placed.has(id)));
  order.push(...inLoop);

  const result = new Map<string, ExpectedLine>();
  for (const id of order) {
    work.steps += 1;
    const line = dated.get(id)!;
    const length = daysBetween(line.plannedStart, line.plannedEnd);
    let expectedStart: string;
    let expectedEnd: string;
    let pushedBy: string | null = null;
    let state: ExpectedLine['state'];
    if (line.progress >= 100 || line.actualEnd) {
      state = 'finished';
      expectedStart = line.actualStart ?? line.plannedStart;
      expectedEnd = line.actualEnd ?? line.plannedEnd;
    } else if (line.actualStart || line.progress > 0) {
      state = 'started';
      expectedStart = line.actualStart ?? line.plannedStart;
      const { forecastEnd } = taskForecast({
        start: expectedStart,
        plannedEnd: line.plannedEnd,
        progress: line.progress,
        costToDate: 0,
        budget: null,
        today,
      });
      expectedEnd = later(forecastEnd ?? line.plannedEnd, today);
    } else {
      state = 'notStarted';
      const own = line.plannedStart < today ? today : line.plannedStart;
      expectedStart = own;
      for (const link of inLoop.has(id) ? [] : (into.get(id) ?? [])) {
        work.steps += 1;
        const before = result.get(link.predecessorId);
        if (!before) {
          continue;
        }
        const allowed = addDays(before.expectedEnd, 1 + link.lagDays);
        if (allowed > expectedStart) {
          expectedStart = allowed;
          pushedBy = link.predecessorId;
        }
      }
      // Pushed later than its own start, it ends past its planned end: `pushedBy` needs no other check.
      expectedEnd = addDays(expectedStart, length);
    }
    result.set(id, {
      expectedStart,
      expectedEnd,
      slipDays: Math.max(0, daysBetween(line.plannedEnd, expectedEnd)),
      totalFloat: 0,
      critical: false,
      pushedBy,
      state,
    });
  }

  const end = [...result.values()].reduce<string | null>((last, line) => (last === null || line.expectedEnd > last ? line.expectedEnd : last), null);

  // Backwards: the latest each line may end without moving `end`.
  if (end !== null) {
    const latestEnd = new Map<string, string>();
    for (let at = order.length - 1; at >= 0; at -= 1) {
      const id = order[at]!;
      work.steps += 1;
      let latest = end;
      for (const link of inLoop.has(id) ? [] : (outOf.get(id) ?? [])) {
        work.steps += 1;
        const after = result.get(link.successorId)!;
        const afterLatestEnd = latestEnd.get(link.successorId);
        // Only the links the forward pass followed: a successor started, finished or in a loop waits for no one.
        if (after.state !== 'notStarted' || inLoop.has(link.successorId) || afterLatestEnd === undefined) {
          continue;
        }
        // The successor's latest start, back across the link.
        const afterLatestStart = addDays(afterLatestEnd, -daysBetween(after.expectedStart, after.expectedEnd));
        const bound = addDays(afterLatestStart, -1 - link.lagDays);
        if (bound < latest) {
          latest = bound;
        }
      }
      latestEnd.set(id, latest);
      const line = result.get(id)!;
      line.totalFloat = Math.max(0, daysBetween(line.expectedEnd, latest));
      line.critical = line.state !== 'finished' && line.totalFloat === 0;
    }
  }

  return { lines: result, end };
}

/** The schedule's own alerts (docs/33 §3.5): worked out, never stored. */
export enum ScheduleAlertKind {
  /** Planned start passed, no fact on the line. */
  NOT_STARTED = 'notStarted',
  /** Not started, its expected end past its planned end because of a predecessor: `causeTaskId`. */
  PUSHED = 'pushed',
}

export interface ScheduleAlert {
  kind: ScheduleAlertKind;
  taskId: string;
  /** For `pushed`: the predecessor that pushes it — a line of the same planning. `null` otherwise. */
  causeTaskId: string | null;
}

/**
 * `notStarted` and `pushed`, for the lines of `schedule`. They name planning
 * lines only, never a person (docs/26). Separate from `FigureAlertKind` until
 * the figures carry them: the web and the phone list its kinds exhaustively.
 */
export function scheduleAlerts(lines: readonly ScheduleLine[], schedule: ExpectedSchedule, today: string): ScheduleAlert[] {
  const alerts: ScheduleAlert[] = [];
  for (const line of lines) {
    const expected = schedule.lines.get(line.id);
    if (!expected || expected.state !== 'notStarted') {
      continue;
    }
    if (line.plannedStart !== null && line.plannedStart < today) {
      alerts.push({ kind: ScheduleAlertKind.NOT_STARTED, taskId: line.id, causeTaskId: null });
    }
    if (expected.pushedBy !== null) {
      alerts.push({ kind: ScheduleAlertKind.PUSHED, taskId: line.id, causeTaskId: expected.pushedBy });
    }
  }
  return alerts;
}
