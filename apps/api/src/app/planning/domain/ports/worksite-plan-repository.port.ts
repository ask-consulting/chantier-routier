import { IWorksiteTask } from '@chantia/shared';
import { NewTask } from '../plan-tree';

export const WORKSITE_PLAN_REPOSITORY_PORT = Symbol('WORKSITE_PLAN_REPOSITORY_PORT');

export interface WorksitePeriod {
  start: string | null;
  end: string | null;
}

/** No tenant in any signature: the Prisma layer scopes these to the caller. */
export interface WorksitePlanRepositoryPort {
  /** `null` when the worksite does not exist for the caller. */
  findPeriod(worksiteId: string): Promise<WorksitePeriod | null>;
  /** The stored lines, as a tree. Lines with children hold no dates here. */
  findTree(worksiteId: string): Promise<IWorksiteTask[]>;
  /** Writes every line, unless the worksite has some. `false` when it does. */
  createIfEmpty(organizationId: string, worksiteId: string, tasks: NewTask[]): Promise<boolean>;
  /**
   * Deletes every line — unless the contract's items are linked to some, or
   * expenses are booked on some: what holds it then, and nothing is deleted.
   */
  deleteAll(worksiteId: string): Promise<'deleted' | 'contractItems' | 'expenses' | 'paid'>;
  /** `null` when the line does not exist for the caller. */
  findTaskShape(id: string): Promise<{ hasChildren: boolean; worksiteId: string; isControl: boolean } | null>;
  updateDates(id: string, plannedStart: string, plannedEnd: string): Promise<void>;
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
