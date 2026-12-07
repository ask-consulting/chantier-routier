import { ICompletionEvent } from '@chantia/shared';
import type { NamedAuthor } from '@shared/accounts/named-author';

export const COMPLETION_PORT = Symbol('COMPLETION_PORT');

/** What the task's lock found against the box (docs/27): the event is then not written. */
export type TaskRefusal = 'unknown' | 'completed' | 'children' | 'control' | 'measured';

/** The task named, in the caller's company. */
export interface TaskRef {
  id: string;
  organizationId: string;
}

/** A mark found under its key: what a replay is checked against. */
export interface KeyedDone {
  event: ICompletionEvent;
  taskId: string;
  authorId: string | null;
  requestDigest: string;
}

/** Another event since the one read: its own words for the refusal. */
export interface Changed {
  kind: 'changed';
  latest: ICompletionEvent;
}

export type DoneOutcome = TaskRefusal | Changed | { kind: 'already' | 'written'; event: ICompletionEvent };
export type ReopenOutcome = TaskRefusal | Changed | { kind: 'notDone' } | { kind: 'written'; event: ICompletionEvent };

/**
 * A percentage entered by `PATCH …/progress`, while it is served (docs/27,
 * until step 4) — provisional: on a box, 100 marks it done as `done` does;
 * lowering a box done is gone; 1 to 99 makes it to requalify.
 */
export type PercentageOutcome = TaskRefusal | 'changed' | 'manualRemoved' | 'written';

/** The key's unique index broke: another request wrote under it first. */
export class CompletionClientIdClash extends Error {}

export interface CompletionPort {
  findByClientId(clientId: string): Promise<KeyedDone | null>;
  /** Under the task's lock: refused, changed since `basedOn`, done already on it, or marked. */
  markDone(task: TaskRef, by: NamedAuthor, basedOn: string | null, key: { clientId: string; digest: string }): Promise<DoneOutcome>;
  /** Under the task's lock, as `markDone`: a percentage entered by hand (provisional, docs/27). `previous`: the value read. */
  enterPercentage(taskId: string, by: NamedAuthor, progress: number, previous?: number): Promise<PercentageOutcome>;
  /** Under the task's lock: refused, changed since `basedOn`, not done, or reopened. */
  reopen(task: TaskRef, by: NamedAuthor, basedOn: string | null, reason: string): Promise<ReopenOutcome>;
  /** The task's history, the most recent first. */
  list(taskId: string): Promise<ICompletionEvent[]>;
}
