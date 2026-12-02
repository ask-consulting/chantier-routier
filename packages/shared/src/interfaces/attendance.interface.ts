/**
 * The daily roll call of a worksite: who was there, how long, on which task.
 *
 * One row per worker and day on a worksite (`timesheets`). The task is
 * deduced from the worker's assignments that day; when there are several the
 * foreman picks one — the cost of an hour always lands on a task (docs/02 §1).
 */

export interface IAttendanceTask {
  id: string;
  label: string;
}

export interface IAttendanceEntry {
  workerId: string;
  workerName: string;
  qualification: string | null;
  /** `null` until somebody records this worker for the day. */
  present: boolean | null;
  hours: number | null;
  /** The task the day is costed on — recorded, or deduced when there is only one. */
  taskId: string | null;
  /** The tasks this worker is on that day: what the foreman picks from. */
  tasks: IAttendanceTask[];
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
  /** Required only when the worker is on several tasks that day. */
  taskId?: string | null;
}
