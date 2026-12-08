import { IWorksiteTask } from '@chantia/shared';
import { NewTask } from '../plan-tree';

export const WORKSITE_PLAN_REPOSITORY_PORT = Symbol('WORKSITE_PLAN_REPOSITORY_PORT');

/** A line to add: its place, its label, its dates — both or neither. */
export interface NewLine {
  parentId: string | null;
  label: string;
  afterId: string | null;
  plannedStart: string | null;
  plannedEnd: string | null;
}

/**
 * What adding a line came to:
 * - `unknown`: the worksite, the parent or the line to follow is not this worksite's;
 * - `completed`: the worksite is completed;
 * - `tooDeep`: under a subtask;
 * - `afterNotSibling`: the line to follow is the worksite's, not beside the new one;
 * - `inUse`: the parent, a lowest line, holds something — a line under it would take none of it.
 */
export type AddedLine =
  | { kind: 'added'; task: IWorksiteTask }
  | { kind: 'unknown'; id: string }
  | { kind: 'completed' | 'tooDeep' | 'afterNotSibling' | 'inUse' };

/** A line's change: its label, its dates — at least one. */
export interface LineChange {
  label?: string;
  plannedStart?: string;
  plannedEnd?: string;
}

export interface WorksitePeriod {
  start: string | null;
  end: string | null;
}

/** No tenant in any signature: the Prisma layer scopes these to the caller. */
/** A line deleted, and what went with it — for the trace; or why not. */
export type DeletedLine = { kind: 'deleted'; worksiteId: string; linesBelow: number } | { kind: 'unknown' | 'completed' | 'records' };

export interface WorksitePlanRepositoryPort {
  /** `null` when the worksite does not exist for the caller. */
  findPeriod(worksiteId: string): Promise<WorksitePeriod | null>;
  /** The stored lines, as a tree. Lines with children hold no dates here. */
  findTree(worksiteId: string): Promise<IWorksiteTask[]>;
  /** Writes every line, unless the worksite has some. `false` when it does. */
  /** Under the worksite's lock: `exists` when it has a planning already, `completed` when the worksite is. */
  createIfEmpty(organizationId: string, worksiteId: string, tasks: NewTask[]): Promise<'created' | 'exists' | 'completed'>;
  /**
   * Deletes every line — unless the contract's items are linked to some, or
   * expenses are booked on some: what holds it then, and nothing is deleted.
   */
  /** Under the worksite's lock, as every edit of the planning: `completed` when the worksite is. */
  deleteAll(worksiteId: string): Promise<'deleted' | 'unknown' | 'completed' | 'contractItems' | 'expenses' | 'paid' | 'records'>;
  /** `null` when the line does not exist for the caller. */
  findTaskShape(id: string): Promise<{ hasChildren: boolean; worksiteId: string; isControl: boolean; worksiteCompleted: boolean } | null>;
  /** Adds a line by hand, under the worksite's lock. */
  addLine(organizationId: string, worksiteId: string, line: NewLine): Promise<AddedLine>;
  /** Under the worksite's lock, as adding a line: `hasChildren` when dates go to a line with lines under it. */
  updateTask(id: string, change: LineChange): Promise<'done' | 'unknown' | 'completed' | 'hasChildren'>;
  /**
   * Deletes a line and its subtree, with what only describes them — unless a
   * fact is recorded on one (`records`), under the worksite's lock.
   */
  deleteLine(id: string): Promise<DeletedLine>;
  /**
   * Writes an entered progress, unless the line is linked to contract items —
   * checked in the same statement: `false` then, its progress being its
   * quantities'.
   */
  /**
   * Sets a lowest line's progress — on `previous`, the value read, when given.
   * `fromQuantities`: its progress comes from its quantities; `changed`: it is no longer `previous`.
   */
  updateProgress(id: string, progress: number, previous?: number): Promise<'done' | 'fromQuantities' | 'changed'>;
}
