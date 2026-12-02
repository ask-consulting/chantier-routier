import type {
  DatedRate,
  DatedTask,
  IAttendanceCorrection,
  IAttendanceState,
  PayMode,
} from '@chantia/shared';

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
  /** The changes made after validation, latest first. */
  corrections: IAttendanceCorrection[];
}

/** A change to a validated day, written with it. */
export interface CorrectionRow {
  correctedById: string;
  correctedByLabel: string;
  reason: string;
  before: IAttendanceState;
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
  /** The rate in force that day, frozen on the row. `null` when absent. */
  payMode: PayMode | null;
  rate: number | null;
}

/** No tenant in any signature: the Prisma layer scopes them to the caller (docs/09). */
export interface AttendancePort {
  worksiteExists(worksiteId: string): Promise<boolean>;
  isMember(worksiteId: string, userId: string): Promise<boolean>;
  findRoster(worksiteId: string): Promise<RosterRow[]>;
  findDay(worksiteId: string, date: string): Promise<DayRow[]>;
  /**
   * The rate history a day is paid from: the task's assignment when it is on
   * a task, else the worker's attachment to the worksite, else the worker's
   * own rate.
   */
  findRateHistory(workerId: string, worksiteId: string, taskId: string | null): Promise<DatedRate[]>;
  /**
   * Creates or replaces the worker's row for the day, keeping its validation.
   * With `correction`, writes it too, in the same transaction.
   */
  record(row: RecordRow, correction?: CorrectionRow): Promise<void>;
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
