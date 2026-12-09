import { planDays, PlanNodeLevel, type IWorksiteTask } from '@chantia/shared';

export interface GanttRow {
  task: IWorksiteTask;
  depth: number;
}

export interface GanttWindow {
  start: string;
  end: string;
}

/** A planning opens on its phases and tasks: the subtasks are one click away. */
export function initiallyCollapsed(tasks: readonly IWorksiteTask[]): Set<string> {
  const ids = new Set<string>();
  const visit = (nodes: readonly IWorksiteTask[]): void => {
    for (const node of nodes) {
      if (node.level === PlanNodeLevel.TASK && node.children.length > 0) {
        ids.add(node.id);
      }
      visit(node.children);
    }
  };
  visit(tasks);
  return ids;
}

/** The lines to draw, in order, leaving out what is under a collapsed one. */
export function visibleRows(
  tasks: readonly IWorksiteTask[],
  collapsed: ReadonlySet<string>,
  depth = 0,
): GanttRow[] {
  return tasks.flatMap((task) => [
    { task, depth },
    ...(collapsed.has(task.id) ? [] : visibleRows(task.children, collapsed, depth + 1)),
  ]);
}

/** Where a period sits on the chart, in percent of its width. */
export function barPosition(
  start: string,
  end: string,
  window: GanttWindow,
): { left: number; width: number } {
  const total = planDays(window.start, window.end);
  return {
    left: ((planDays(window.start, start) - 1) / total) * 100,
    width: (planDays(start, end) / total) * 100,
  };
}

/** The position of today, or `null` when the chart does not reach it. */
export function todayPosition(today: string, window: GanttWindow): number | null {
  if (today < window.start || today > window.end) {
    return null;
  }
  return ((planDays(window.start, today) - 0.5) / planDays(window.start, window.end)) * 100;
}

/** The first day of each month of the chart, and where it falls. */
export function monthTicks(window: GanttWindow): { day: string; left: number }[] {
  const ticks: { day: string; left: number }[] = [];
  const [year = 0, month = 1] = window.start.split('-').map(Number);
  const cursor = new Date(Date.UTC(year, month - 1, 1));
  while (cursor.toISOString().slice(0, 10) <= window.end) {
    const day = cursor.toISOString().slice(0, 10);
    ticks.push({ day, left: day < window.start ? 0 : barPosition(day, day, window).left });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return ticks;
}

/**
 * The chart's days, widened to take a day in — the market's last: a planning
 * ending before it, or after, still shows where it falls.
 */
export function windowWith(window: GanttWindow | null, day: string | null): GanttWindow | null {
  if (!window || day === null) {
    return window;
  }
  return { start: day < window.start ? day : window.start, end: day > window.end ? day : window.end };
}

/** A line whose planned end is past the market's last day. Ending on that day is in time. */
export function endsAfter(task: Pick<IWorksiteTask, 'plannedEnd'>, contractualEnd: string | null): boolean {
  return contractualEnd !== null && task.plannedEnd !== null && task.plannedEnd > contractualEnd;
}

/** Where a day ends on the chart, in percent of its width: the market's last day is drawn after it. */
export function dayEndPosition(day: string, window: GanttWindow): number {
  return (planDays(window.start, day) / planDays(window.start, window.end)) * 100;
}

/** A hatching over a bar: a line ending late is told apart by more than its colour. */
export const LATE_HATCH = 'repeating-linear-gradient(135deg, transparent 0 4px, rgb(255 255 255 / 0.55) 4px 7px)';
