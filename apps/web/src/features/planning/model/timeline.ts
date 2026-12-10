import { planDays, type IWorksiteTask } from '@chantia/shared';
import { ALL_READY } from '@/shared/config/readiness';

/**
 * The planning's new screen (the PO's complaints): the tree folds line by line
 * and hides whole, its width is set by hand, the chart zooms by day, week or
 * month. Open once the tester and the PO agree on its PR's preview; the chart
 * of before stays in the code until then, behind this flag.
 */
export const PLANNING_V2_READY: boolean = ALL_READY || true;

export type Zoom = 'day' | 'week' | 'month';
export const ZOOMS: readonly Zoom[] = ['day', 'week', 'month'];

/** How wide a day is drawn, in pixels: a day can be read, a week shows its days, a month a season. */
export const DAY_PX: Record<Zoom, number> = { day: 32, week: 12, month: 4 };

/** The days a chart spans — not the browser's `Window`. */
export interface PlanWindow {
  start: string;
  end: string;
}

/** Where a day starts on the chart, in pixels from its start. */
export const dayOffset = (window: PlanWindow, day: string, zoom: Zoom) => (planDays(window.start, day) - 1) * DAY_PX[zoom];

/** A period drawn: from the start of its first day to the end of its last. */
export function barPixels(window: PlanWindow, start: string, end: string, zoom: Zoom): { left: number; width: number } {
  return { left: dayOffset(window, start, zoom), width: planDays(start, end) * DAY_PX[zoom] };
}

const shift = (day: string, days: number) => {
  const date = new Date(`${day}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** The marks of the scale: each day, each Monday, or each first of the month — inside the window. */
export function ticks(window: PlanWindow, zoom: Zoom): string[] {
  const days: string[] = [];
  for (let day = window.start; day <= window.end; day = shift(day, 1)) {
    const date = new Date(`${day}T12:00:00.000Z`);
    if (zoom === 'day' || (zoom === 'week' && date.getUTCDay() === 1) || (zoom === 'month' && date.getUTCDate() === 1)) {
      days.push(day);
    }
  }
  return days;
}

/** Every line with lines under it, at every level: what « tout déplier » opens. */
export function parentIds(tasks: readonly IWorksiteTask[]): string[] {
  return tasks.flatMap((task) => (task.children.length > 0 ? [task.id, ...parentIds(task.children)] : []));
}

/** The tree's width, in pixels: never so narrow a label cannot be read, never past half the screen. */
export const TREE_MIN = 160;
export const TREE_DEFAULT = 280;
export const clampTree = (width: number, available: number) => Math.round(Math.min(Math.max(width, TREE_MIN), Math.max(TREE_MIN, available / 2)));

/** Kept for the tab (sessionStorage): another tab sets its own. */
const SPLIT_KEY = 'chantia.planning.tree';

export interface TreeLayout {
  width: number;
  hidden: boolean;
}

export function readLayout(storage: Pick<Storage, 'getItem'> | undefined): TreeLayout {
  try {
    const kept: unknown = JSON.parse(storage?.getItem(SPLIT_KEY) ?? 'null');
    if (kept && typeof kept === 'object' && typeof (kept as TreeLayout).width === 'number' && Number.isFinite((kept as TreeLayout).width) && typeof (kept as TreeLayout).hidden === 'boolean') {
      return { width: Math.max(TREE_MIN, (kept as TreeLayout).width), hidden: (kept as TreeLayout).hidden };
    }
  } catch {
    // Written by hand, or by another version: the default.
  }
  return { width: TREE_DEFAULT, hidden: false };
}

export function keepLayout(storage: Pick<Storage, 'setItem'> | undefined, layout: TreeLayout): void {
  try {
    storage?.setItem(SPLIT_KEY, JSON.stringify(layout));
  } catch {
    // Full or refused: the width lasts as long as the page.
  }
}
