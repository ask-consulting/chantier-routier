import { lateDays, rollUpSchedule, type ControlResult, type ITaskMeasureFigures, type TaskProgressBy } from '@chantia/shared';

/** A line of the planning as this screen reads it: online in full, from the phone only what is kept (docs/24 §4). */
export interface PlanLine {
  id: string;
  level: string;
  label: string;
  isControl: boolean;
  plannedStart: string | null;
  plannedEnd: string | null;
  progress: number;
  /**
   * Its progress comes from the quantities recorded: entered there, never by hand.
   * @deprecated Read `progressBy` through `measuredByQuantities`; kept until the 410 of docs/27 step 4.
   */
  progressFromQuantities?: boolean;
  /** Where its progress comes from (docs/27): a box to mark when `done`. Absent from an API that does not say it yet. */
  progressBy?: TaskProgressBy;
  /** The box's latest event, `null` for none: the `basedOn` a mark sends back. */
  completionId?: string | null;
  /** Measured in one unit: done over planned. `null` otherwise, mixed units included. Quantities only, never an amount. */
  measure?: ITaskMeasureFigures | null;
  /** Marked done: when. Who is said online only. */
  doneAt?: string | null;
  /** Who marked it: online only, never kept on the phone. `null` with a `doneAt`: taken over from before. */
  doneByLabel?: string | null;
  /** Online, the whole check; from the phone, only its result and day. */
  lastCheck?: { result: ControlResult; checkedAt: string; checkedByLabel?: string; comment?: string | null; photoCount?: number } | null;
  children: PlanLine[];
}

/** A lowest line, with the labels of the lines above it, outermost first. */
export interface Leaf {
  line: PlanLine;
  path: string[];
}

/** The lowest lines, in the planning's order; a parent's own dates come from its children (`rollUpSchedule`). */
export function leavesOf(lines: readonly PlanLine[], above: readonly string[] = []): Leaf[] {
  return lines.flatMap((line) => (line.children.length === 0 ? [{ line, path: [...above] }] : leavesOf(line.children, [...above, line.label])));
}

/** The planning with every parent dated by its children (#332: a parent's own dates go). */
export const dated = (lines: readonly PlanLine[]): PlanLine[] => rollUpSchedule(lines);

/** The lowest lines late on `today` (Tunis day), the latest first — the rule `summarizePlan` tells a delay by. */
export function lateLines(lines: readonly PlanLine[], today: string): (Leaf & { days: number })[] {
  return leavesOf(lines)
    .map((leaf) => ({ ...leaf, days: lateDays(leaf.line, today) }))
    .filter((leaf) => leaf.days > 0)
    .sort((a, b) => b.days - a.days);
}

const DAY_MS = 86_400_000;
const plus = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The days the screen looks ahead, today included: seven, rolling — no « week », Saturdays differ from site to site. */
export const COMING_DAYS = 7;

export type Coming = Leaf & { kind: 'starts' | 'ends' | 'both'; on: string };

/**
 * The lowest lines that start or end within the next seven days, by date. A
 * line that ends in them shows even with no progress, started or not; a line
 * done, or without dates, never does.
 */
export function comingLines(lines: readonly PlanLine[], today: string): Coming[] {
  const last = plus(today, COMING_DAYS - 1);
  const within = (day: string | null): day is string => day !== null && day >= today && day <= last;
  return leavesOf(lines)
    .flatMap((leaf): Coming[] => {
      const { plannedStart, plannedEnd, progress } = leaf.line;
      if (progress >= 100 || plannedStart === null || plannedEnd === null) {
        return [];
      }
      if (within(plannedStart)) {
        // Starts and ends within the seven days: both said.
        return [{ ...leaf, kind: within(plannedEnd) ? 'both' : 'starts', on: plannedStart }];
      }
      return within(plannedEnd) ? [{ ...leaf, kind: 'ends', on: plannedEnd }] : [];
    })
    .sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
}

/** The lines that open: every one with lines under it — for « tout déplier ». */
export function parentIds(lines: readonly PlanLine[]): string[] {
  return lines.flatMap((line) => (line.children.length > 0 ? [line.id, ...parentIds(line.children)] : []));
}

/** A quantity as the phone shows it: Latin digits in both languages, two decimals at most, none when whole. */
export const quantity = (value: number) => String(Math.round(value * 100) / 100);

/**
 * « 30 / 100 t »: done over planned, in the line's unit — isolated left to
 * right, so an Arabic sentence never turns the figures round (docs/27).
 */
export const doneOverPlanned = (measure: ITaskMeasureFigures, unit: string) => `\u2066${quantity(measure.done)} / ${quantity(measure.planned)} ${unit}\u2069`;

/**
 * Whether a line's progress comes from its quantities: `progressBy` decides
 * once the API sends it — the one source of truth (docs/27) — and the old
 * `progressFromQuantities` only from an API that does not yet.
 */
export const measuredByQuantities = (line: Pick<PlanLine, 'progressBy' | 'progressFromQuantities'>) =>
  line.progressBy !== undefined ? line.progressBy === 'quantities' : line.progressFromQuantities === true;
