/**
 * The daily roll call of a worksite: who was there, how long, on which task.
 *
 * One row per worker and day on a worksite (`timesheets`). Everybody attached
 * to the worksite or to one of its tasks is on it. The task is deduced from
 * the worker's assignments that day, picked by the foreman when there are
 * several, and absent for somebody on no task — the day is then a general cost
 * of the worksite, like an expense on no task (docs/02 §6).
 */

export interface IAttendanceTask {
  id: string;
  label: string;
}

/** What a worker's day said, at one moment. */
export interface IAttendanceState {
  present: boolean;
  hours: number;
  taskId: string | null;
}

/**
 * A change made to a validated day: who, when, why, and the day before and
 * after. A validated day is what pay is computed from; changing it afterwards
 * leaves this trace.
 */
export interface IAttendanceCorrection {
  id: string;
  correctedById: string;
  /** The account's email when it corrected. */
  correctedBy: string;
  correctedAt: string;
  reason: string;
  before: IAttendanceState;
  after: IAttendanceState;
}

export interface IAttendanceEntry {
  workerId: string;
  workerName: string;
  qualification: string | null;
  /** `null` until somebody records this worker for the day. */
  present: boolean | null;
  hours: number | null;
  /**
   * The task the day is costed on — recorded, or deduced when there is only
   * one. `null` on a present worker: the worksite itself, a general cost.
   */
  taskId: string | null;
  /** The tasks this worker is on that day: what the foreman picks from. Empty for the worksite's own crew. */
  tasks: IAttendanceTask[];
  /** The changes made to this day after it was validated, latest first. */
  corrections: IAttendanceCorrection[];
}

export interface IAttendanceDay {
  worksiteId: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** Set once the foreman validates the day; from then on only the office may correct it. */
  validatedAt: string | null;
  validatedBy: string | null;
  entries: IAttendanceEntry[];
}

export interface IRecordAttendance {
  present: boolean;
  /** Defaults to a full day when present, zero when absent. */
  hours?: number;
  /**
   * Left out: deduced. `null`: on the worksite, on no task. Needed when the
   * worker is on several tasks that day.
   */
  taskId?: string | null;
  /** Required to change a validated day: it is kept with the correction. */
  reason?: string;
}

/** One day of a worker on a worksite, as the roll call kept it. */
export interface IWorkerAttendanceDay {
  /** `YYYY-MM-DD`. */
  date: string;
  present: boolean;
  /** The task the day is costed on; `null` on the worksite itself. */
  task: IAttendanceTask | null;
  /** Whether the day is validated: from then on, only the office corrects it. */
  validated: boolean;
  /** Hours worked that day on this worksite; 0 when absent. Optional for the previous API. */
  hours?: number;
  /**
   * Hours past the normal day, by `extraHoursOf` — the pay's own rule, never
   * computed by a client. On this worksite's line: the pay adds up a date's
   * lines on every worksite before taking the normal day off. Counted whether
   * validated or not; paid only once validated.
   */
  extraHours?: number;
}

/** A worker's month on one worksite: the days recorded, and — to those who see pay — what they come to. */
export interface IWorkerAttendanceMonth {
  workerId: string;
  workerName: string;
  qualification: string | null;
  worksiteId: string;
  /**
   * The worker's first day known on this worksite, `YYYY-MM-DD`: the earliest
   * of the day they were put on it or on one of its tasks and their first day
   * pointed there. `null` when none is known. A day before it is no day
   * missed. Optional for the previous API.
   */
  onWorksiteFrom?: string | null;
  /** `YYYY-MM`. */
  month: string;
  /** The days recorded on this worksite that month, in order. */
  days: IWorkerAttendanceDay[];
  /**
   * In the smallest unit, at the rates frozen on the days. Absent without
   * `payroll:read` on the whole company (docs/21), and always for an outside
   * party: `budget:read` alone no longer shows it.
   */
  pay?: {
    total: number;
    /** Days present paid by the task: their lump sum is not in `total`. */
    daysByTask: number;
  };
}
