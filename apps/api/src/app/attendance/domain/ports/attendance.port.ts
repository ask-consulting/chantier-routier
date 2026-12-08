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

/** A worker as a worksite knows them: by name, never more. */
export interface WorksiteWorker {
  workerId: string;
  workerName: string;
  qualification: string | null;
  /** The first day known on this worksite, `YYYY-MM-DD`: put on it or on one of its tasks, or first pointed there. `null`: none. */
  onWorksiteFrom: string | null;
}

/** One day of a worker on a worksite, with the rate frozen on it. */
export interface WorkerDayRow {
  /** `YYYY-MM-DD`. */
  date: string;
  present: boolean;
  hours: number;
  task: { id: string; label: string } | null;
  validated: boolean;
  payMode: PayMode | null;
  rate: number | null;
}

/** No tenant in any signature: the Prisma layer scopes them to the caller (docs/09). */
export interface AttendancePort {
  worksiteExists(worksiteId: string): Promise<boolean>;
  findRoster(worksiteId: string): Promise<RosterRow[]>;
  findDay(worksiteId: string, date: string): Promise<DayRow[]>;
  /**
   * The worker, if this worksite has ever had them: attached to it, assigned
   * to one of its tasks, or on one of its roll calls. Any other — of the
   * company or not — is `null`, as an unknown id is.
   */
  findWorksiteWorker(worksiteId: string, workerId: string): Promise<WorksiteWorker | null>;
  /** The worker's days on this worksite from `first` to `last`, in order. */
  findWorkerDays(worksiteId: string, workerId: string, first: string, last: string): Promise<WorkerDayRow[]>;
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
