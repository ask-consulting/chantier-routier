import type { DatedTask } from '@chantia/shared';

export const ATTENDANCE_PORT = Symbol('ATTENDANCE_PORT');

/**
 * A worker on the roll call: attached to the worksite itself, assigned to one
 * of its tasks, or both.
 */
export interface RosterRow {
  workerId: string;
  workerName: string;
  qualification: string | null;
  /** Every task of this worksite the worker is assigned to, with its planned period. */
  tasks: DatedTask[];
}

/** What was recorded for one worker on the day. */
export interface DayRow {
  workerId: string;
  workerName: string;
  qualification: string | null;
  present: boolean;
  hours: number;
  taskId: string | null;
  validatedAt: Date | null;
  validatedById: string | null;
}

export interface RecordRow {
  organizationId: string;
  worksiteId: string;
  workerId: string;
  /** `YYYY-MM-DD`. */
  date: string;
  present: boolean;
  hours: number;
  taskId: string | null;
}

/** No tenant in any signature: the Prisma layer scopes them to the caller (docs/09). */
export interface AttendancePort {
  worksiteExists(worksiteId: string): Promise<boolean>;
  isMember(worksiteId: string, userId: string): Promise<boolean>;
  findRoster(worksiteId: string): Promise<RosterRow[]>;
  findDay(worksiteId: string, date: string): Promise<DayRow[]>;
  /** Creates or replaces the worker's row for the day, keeping its validation. */
  record(row: RecordRow): Promise<void>;
  /**
   * Locks the day: records the given workers as absent, then stamps every row
   * of the day with the validator.
   */
  validateDay(
    organizationId: string,
    worksiteId: string,
    date: string,
    validatedById: string,
    absentWorkerIds: readonly string[],
  ): Promise<void>;
}
