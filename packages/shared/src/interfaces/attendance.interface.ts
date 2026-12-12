import { AbsenceKind, AbsencePart } from '../enums/plan.enums';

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
  /** Why absent, and for how much of the day (docs/21) — optional until the API sends it. */
  absence?: IDayAbsence | null;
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
  /** Typed by whoever corrected — or `ATTENDANCE_AUTO_REASONS.presentOnAbsence`, a code the client words, when a « Present » took a whole day of absence off. */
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
  /** Why absent, once recorded — optional until the API sends it. */
  absence?: IDayAbsence | null;
  /** The day's last change, ISO 8601, `null` before any: sent back as `expectedUpdatedAt`. Optional until the API sends it. */
  updatedAt?: string | null;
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
  /**
   * On the answer of a PUT only: the version that PUT wrote — or the row's,
   * when the day already said it. The next change queued for the same worker
   * sends this one, never the `updatedAt` of `entries`: read after the
   * writing, that one may be somebody else's correction. Left out when the
   * row keeps an absence this PUT did not name and whose version it did not
   * send: nobody there saw it. The next change queued then keeps the version
   * it had — and is told. Absent too from an API that does not send it yet.
   */
  recordedUpdatedAt?: string;
}

/**
 * Why a worker is absent, a whole day or half of one (docs/21, « Mode de
 * paie »): set under « Absent », where the day is recorded. A whole day goes
 * with `present: false` only; half a day may go with half a day present.
 * What only the pay reads: the activity feed never carries it.
 */
export interface IDayAbsence {
  kind: AbsenceKind;
  part: AbsencePart;
}

export interface IRecordAttendance {
  present: boolean;
  /**
   * Left out: unchanged — never reset, so a PUT replayed from an old offline
   * queue keeps a leave set later at the office. One exception, by the state
   * that results (`absenceAfter`): `present: true` without it takes a whole
   * day of absence off — traced as a correction (`ATTENDANCE_AUTO_REASONS`),
   * shown to the accountant — and keeps half a day. `null` takes the reason
   * off: an absence « to qualify », counted and never held back. A whole day
   * sent with `present: true`: 400 `attendance.errors.absenceWhilePresent`,
   * field `absence`. A paid or unpaid leave changed in any way — another
   * kind or part, taken off by `null`, or by a « present » that takes a whole
   * day off — needs `expectedUpdatedAt` as read (`leaveChangeNeedsVersion`):
   * else 409 `form.errors.stale`. The same leave sent again needs nothing. On a validated day, setting or taking off an
   * absence is a change: `reason` required. The mobile sets it under
   * « Absent » only; half a day while present is the web's. A kind, never an
   * amount: a queue may keep it, and the roll call's answer carries none.
   */
  absence?: IDayAbsence | null;
  /**
   * The `updatedAt` read for this worker; `null`: nothing was recorded when
   * read. Needed to change a leave (see `absence`). For any other change, one
   * that is not the row's any more is 409 `form.errors.stale` on this field —
   * unless the day already says what is sent: 200, nothing written. Left out:
   * the last one sent wins, as before (docs/21).
   */
  expectedUpdatedAt?: string | null;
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
  /** Why absent, once recorded — optional until the API sends it. */
  absence?: IDayAbsence | null;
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

export const ATTENDANCE_ABSENCE_ERRORS = {
  /** A whole day of absence on a day recorded present. */
  whilePresent: 'attendance.errors.absenceWhilePresent',
} as const;

/** The reasons the API writes itself on a correction: codes, worded by the client. */
export const ATTENDANCE_AUTO_REASONS = {
  /** A « Present » took off a whole day of absence set before. */
  presentOnAbsence: 'attendance.reasons.presentOnAbsence',
} as const;

/** The day's absence as sent, refused — null when it holds: a whole day sent only with `present: false`. */
export function absenceProblem(day: { present: boolean; absence?: IDayAbsence | null }): (typeof ATTENDANCE_ABSENCE_ERRORS)[keyof typeof ATTENDANCE_ABSENCE_ERRORS] | null {
  return day.present && day.absence?.part === AbsencePart.FULL ? ATTENDANCE_ABSENCE_ERRORS.whilePresent : null;
}

/**
 * The absence a PUT leaves (docs/21): the one sent; left out, the one kept —
 * except a whole day under `present: true`, taken off. Never « present » with
 * a whole day absent. `removed`: a « present » took a whole day off, left out
 * or said `null` alike — traced and shown to the accountant.
 */
export function absenceAfter(kept: IDayAbsence | null, sent: { present: boolean; absence?: IDayAbsence | null }): { absence: IDayAbsence | null; removed: boolean } {
  const takenOff = sent.present && kept?.part === AbsencePart.FULL;
  if (sent.absence !== undefined) {
    return { absence: sent.absence, removed: takenOff && sent.absence === null };
  }
  return takenOff ? { absence: null, removed: true } : { absence: kept, removed: false };
}

const isLeave = (absence: IDayAbsence | null): absence is IDayAbsence =>
  absence?.kind === AbsenceKind.PAID_LEAVE || absence?.kind === AbsenceKind.UNPAID_LEAVE;

/**
 * Whether a PUT changes a paid or unpaid leave kept on the day — in any way:
 * another kind, another part, taken off by `null`, or by a « present »
 * without `absence` that takes a whole day off (`absenceAfter`). Then only
 * with `expectedUpdatedAt` as read: a leave set at the office is not
 * overwritten by an old copy (409 `form.errors.stale`). The same leave sent
 * again, or a PUT that leaves it as it is, needs nothing. Judged on what the
 * day becomes — the API's own rule (security, step B of the pay).
 *
 * The refusal names the leave: `{ field: 'absence', code: 'form.errors.stale' }`
 * (agreed with the back, 11 December 2026), so a screen can say « the office
 * set a leave » rather than « the day changed », which `expectedUpdatedAt`
 * says for any other change.
 */
export function leaveChangeNeedsVersion(kept: IDayAbsence | null, sent: { present: boolean; absence?: IDayAbsence | null }): boolean {
  if (!isLeave(kept)) {
    return false;
  }
  const after = absenceAfter(kept, sent).absence;
  return after === null || after.kind !== kept.kind || after.part !== kept.part;
}

/**
 * Whether a PUT replaces a paid or unpaid leave by no reason or `unjustified`:
 * the narrower rule from before, kept as it was so that no caller changes
 * under its feet.
 *
 * @deprecated The API asks the version for a leave changed in any way —
 * another kind or part, or taken off by a « present »: use
 * `leaveChangeNeedsVersion`, which judges the whole PUT.
 */
export function absenceOverwriteNeedsVersion(kept: IDayAbsence | null, sent: IDayAbsence | null | undefined): boolean {
  return isLeave(kept) && (sent === null || sent?.kind === AbsenceKind.UNJUSTIFIED);
}
