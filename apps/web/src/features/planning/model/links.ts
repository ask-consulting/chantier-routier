import { ApiError, expectedSchedule, PLAN_EDIT_ERRORS, type ExpectedSchedule, type ILinkCycleParams, type ITaskLink, type IWorksiteTask, type ScheduleLine } from '@chantia/shared';
import { ALL_READY } from '@/shared/config/readiness';

/**
 * The links of a planning and the delay they carry (docs/33 §3.6): off until
 * the back serves `IWorksitePlan.links` and the `/plan/links` routes. Closed,
 * the chart is the one before it — one bar a line, no arrow.
 */
export const PLAN_LINKS_READY: boolean = ALL_READY || false;

/** The lowest lines of a planning, in their order: the only ones linked, dated and scheduled. */
export function lowestLines(tasks: readonly IWorksiteTask[]): IWorksiteTask[] {
  return tasks.flatMap((task) => (task.children.length === 0 ? [task] : lowestLines(task.children)));
}

/**
 * The expected dates of the lowest lines — worked out by shared, never here:
 * the API, the web and the phone tell the same delay.
 */
export function planSchedule(tasks: readonly IWorksiteTask[], links: readonly ITaskLink[], today: string): ExpectedSchedule {
  const lines: ScheduleLine[] = lowestLines(tasks).map((task) => ({
    id: task.id,
    plannedStart: task.plannedStart,
    plannedEnd: task.plannedEnd,
    progress: task.progress,
    actualStart: task.actualStart ?? null,
    actualEnd: task.actualEnd ?? null,
  }));
  return expectedSchedule(lines, links, today);
}

/** Each line's predecessors, as links, in the planning's order of the links. */
export function linksInto(links: readonly ITaskLink[]): Map<string, ITaskLink[]> {
  const into = new Map<string, ITaskLink[]>();
  for (const link of links) {
    into.set(link.successorId, [...(into.get(link.successorId) ?? []), link]);
  }
  return into;
}

/** An arrow, in the chart's pixels: from the end of a bar down, then along, to the start of another. */
export interface LinkArrow {
  id: string;
  /** Where the predecessor ends. */
  fromX: number;
  fromY: number;
  /** Where the successor starts. */
  toX: number;
  toY: number;
}

/**
 * The arrows to draw between rows shown: a link to or from a folded line, or a
 * line without dates, has none. `place` gives a line's expected bar, `rowY`
 * the middle of its row.
 */
export function linkArrows(
  links: readonly ITaskLink[],
  rowY: ReadonlyMap<string, number>,
  place: (id: string) => { left: number; width: number } | null,
): LinkArrow[] {
  return links.flatMap((link) => {
    const fromY = rowY.get(link.predecessorId);
    const toY = rowY.get(link.successorId);
    const from = place(link.predecessorId);
    const to = place(link.successorId);
    if (fromY === undefined || toY === undefined || !from || !to) {
      return [];
    }
    return [{ id: link.id, fromX: from.left + from.width, fromY, toX: to.left, toY }];
  });
}

/** The elbow of an arrow, as an SVG path: down from the predecessor's end, then along its successor's row. */
export function arrowPath(arrow: LinkArrow): string {
  return `M ${arrow.fromX} ${arrow.fromY} V ${arrow.toY} H ${arrow.toX}`;
}

/** What a refusal of a link says (docs/33 §4.3), and the loop's labels for `linkCycle`. */
export function linkErrorKey(error: unknown): { key: 'cycle' | 'exists' | 'limit' | 'notLeaf' | 'lag' | 'self' | 'completed' | 'gone' | 'failed'; path?: string[]; truncated?: boolean } {
  if (!(error instanceof ApiError)) {
    return { key: 'failed' };
  }
  if (error.status === 404) {
    return { key: 'gone' };
  }
  const field = error.fields?.[0];
  switch (field?.code) {
    case PLAN_EDIT_ERRORS.linkCycle: {
      const params = field.params as Partial<ILinkCycleParams> | undefined;
      const path = Array.isArray(params?.path) ? params.path.filter((label): label is string => typeof label === 'string') : [];
      return { key: 'cycle', path, truncated: params?.truncated === true };
    }
    case PLAN_EDIT_ERRORS.linkExists:
      return { key: 'exists' };
    case PLAN_EDIT_ERRORS.linkLimit:
      return { key: 'limit' };
    case PLAN_EDIT_ERRORS.linkNotLeaf:
      return { key: 'notLeaf' };
    case PLAN_EDIT_ERRORS.linkLagRange:
      return { key: 'lag' };
    case PLAN_EDIT_ERRORS.linkSelf:
      return { key: 'self' };
    case 'form.errors.worksiteCompleted':
      return { key: 'completed' };
    default:
      return { key: 'failed' };
  }
}
