import {
  AbsenceKind,
  absenceAfter,
  AbsencePart,
  ATTENDANCE_AUTO_REASONS,
  type IAttendanceEntry,
  type IDayAbsence,
  type IRecordAttendance,
  leaveChangeNeedsVersion,
} from '@chantia/shared';
import { ALL_READY } from '@/shared/config/readiness';

/**
 * Whether the web's roll call says why somebody is absent (docs/21, « Mode
 * de paie », API step B): a leave paid or not, an absence not justified, a
 * whole day or half of one — and, the web's own case, half a day of leave on
 * a day present. Closed until the back's step B serves `absence` on the PUT.
 */
export const ATTENDANCE_ABSENCE_READY: boolean = ALL_READY || false;

/** The kinds, in the order offered. */
export const ABSENCE_KINDS = [AbsenceKind.PAID_LEAVE, AbsenceKind.UNPAID_LEAVE, AbsenceKind.UNJUSTIFIED] as const;

/** The absence kept on a day, `null` for none or one « to qualify » (no reason yet). */
export const keptAbsence = (entry: Pick<IAttendanceEntry, 'absence'>): IDayAbsence | null => entry.absence ?? null;

/**
 * Which parts a row may take: absent, the whole day or half; present, half
 * only — a whole day while present is refused (`absenceWhilePresent`). A day
 * not tapped yet takes none: the roll call says present or absent first.
 */
export function partsFor(entry: Pick<IAttendanceEntry, 'present'>): readonly AbsencePart[] {
  if (entry.present === true) {
    return [AbsencePart.HALF];
  }
  return entry.present === false ? [AbsencePart.FULL, AbsencePart.HALF] : [];
}

/**
 * A kind picked: its part is the one kept when it still fits the row, else
 * the row's first — a whole day when absent, half a day when present.
 */
export function withKind(entry: Pick<IAttendanceEntry, 'present' | 'absence'>, kind: AbsenceKind): IDayAbsence | null {
  const parts = partsFor(entry);
  if (parts.length === 0) {
    return null;
  }
  const kept = keptAbsence(entry)?.part;
  return { kind, part: kept !== undefined && parts.includes(kept) ? kept : parts[0]! };
}

/** A part picked: the kind kept with it — nothing to change without one. */
export function withPart(entry: Pick<IAttendanceEntry, 'present' | 'absence'>, part: AbsencePart): IDayAbsence | null {
  const kept = keptAbsence(entry);
  return kept !== null && partsFor(entry).includes(part) ? { kind: kept.kind, part } : null;
}

/**
 * The PUT for an absence chosen on a row: the presence as recorded, the
 * absence sent (`null` takes the reason off — « to qualify »). A leave
 * changed in any way — another kind or part, taken off — goes with the day's
 * `updatedAt` as read (`leaveChangeNeedsVersion`), the API's guard against an
 * old copy overwriting a leave set at the office (409 `form.errors.stale`);
 * without it read, nothing is sent: `null`.
 */
export function absencePayload(entry: Pick<IAttendanceEntry, 'present' | 'absence' | 'updatedAt'>, sent: IDayAbsence | null): IRecordAttendance | null {
  if (entry.present === null) {
    return null;
  }
  const needsVersion = leaveChangeNeedsVersion(keptAbsence(entry), { present: entry.present, absence: sent });
  if (needsVersion && !entry.updatedAt) {
    return null;
  }
  return { present: entry.present, absence: sent, ...(needsVersion && entry.updatedAt ? { expectedUpdatedAt: entry.updatedAt } : {}) };
}

/**
 * What a tap on the name will take off, said before it is sent: « Present »
 * without `absence` takes a whole day of absence off (traced, shown to the
 * accountant), and keeps half a day — the API's rule (`absenceAfter`).
 */
export function tapRemovesAbsence(entry: Pick<IAttendanceEntry, 'present' | 'absence'>, present: boolean): boolean {
  return absenceAfter(keptAbsence(entry), { present }).removed;
}

/** A leave, paid or not: said on the roll call even while the reasons are not offered — it is what the day is paid on. */
export const onLeave = (entry: Pick<IAttendanceEntry, 'present' | 'absence'>): boolean => {
  const kind = entry.present === true ? undefined : keptAbsence(entry)?.kind;
  return kind === AbsenceKind.PAID_LEAVE || kind === AbsenceKind.UNPAID_LEAVE;
};

/** A leave that this presence takes off: a whole day of it — half a day stays. Never done without being said. */
export const takesLeaveOff = (entry: Pick<IAttendanceEntry, 'present' | 'absence'>, present: boolean): boolean =>
  onLeave(entry) && tapRemovesAbsence(entry, present);

/**
 * The reason of a correction nobody typed: a code of the API, as a message
 * key — one this version does not know says only that nobody typed it, never
 * the code. `null`: typed by whoever corrected, shown as it is.
 */
export const autoReason = (reason: string): 'autoReason.presentOnAbsence' | 'autoReason.other' | null =>
  reason === ATTENDANCE_AUTO_REASONS.presentOnAbsence ? 'autoReason.presentOnAbsence' : reason.startsWith('attendance.reasons.') ? 'autoReason.other' : null;

/**
 * The PUT of a tap on a name: the presence, and the task when one is picked.
 * A « present » that takes a whole day of leave off (`absenceAfter`) goes with
 * the day's `updatedAt` as read, as the absence's choice does — a leave set
 * at the office wins over a tap on an old page. Without it read, it goes as
 * it is: the API answers 409 and the day is read again, never a leave lost.
 */
export function tapPayload(entry: Pick<IAttendanceEntry, 'absence' | 'updatedAt'>, present: boolean, taskId?: string | null): IRecordAttendance {
  const payload: IRecordAttendance = taskId === undefined ? { present } : { present, taskId };
  return leaveChangeNeedsVersion(keptAbsence(entry), { present }) && entry.updatedAt ? { ...payload, expectedUpdatedAt: entry.updatedAt } : payload;
}

/** Same absence, or both none. */
export const sameAbsence = (a: IDayAbsence | null, b: IDayAbsence | null): boolean =>
  a === null || b === null ? a === b : a.kind === b.kind && a.part === b.part;
