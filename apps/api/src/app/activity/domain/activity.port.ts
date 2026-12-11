import type { ActivityKind } from '@chantia/shared';
import type { ActivityCursor } from './activity-cursor';

export const ACTIVITY_PORT = Symbol('ActivityPort');

/** An event as kept: its actor an account id, named when read. */
export interface ActivityRow {
  id: string;
  kind: string;
  occurredAt: Date;
  actorId: string | null;
  taskId: string | null;
  taskLabel: string | null;
  subjectId: string | null;
  subjectLabel: string | null;
  params: unknown;
}

export interface ActivityPort {
  /**
   * A worksite's events of the caller's company, newest first by
   * `(occurredAt, id)`, strictly before `before`; only `kinds` when given —
   * filtered in the query, before the bound, so that a page is never holed.
   */
  page(worksiteId: string, options: { kinds: readonly ActivityKind[] | null; before: ActivityCursor | null; take: number }): Promise<ActivityRow[]>;
  /**
   * The names of these workers, of the caller's company only, not deleted: a
   * worker's name is never kept in an event (it could never be erased), so it
   * is read here — a worker erased, or deleted, or of another company, is
   * not there and the event names nobody.
   */
  workerNames(workerIds: readonly string[]): Promise<{ id: string; name: string }[]>;
  /** `YYYY-MM-DD`: the day the feed began. */
  trackedSince(): Promise<string>;
}
