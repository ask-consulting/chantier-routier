import {
  AbsenceKind,
  absenceAfter,
  absenceOverwriteNeedsVersion,
  AbsencePart,
  type IAttendanceEntry,
  type IDayAbsence,
  type IRecordAttendance,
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
 * absence sent (`null` takes the reason off — « to qualify »). Replacing a
 * leave by no reason or « not justified » goes with the day's `updatedAt` as
 * read, the API's guard against an old copy overwriting a leave set at the
 * office (409 `form.errors.stale`); without it read, nothing is sent: `null`.
 */
export function absencePayload(entry: Pick<IAttendanceEntry, 'present' | 'absence' | 'updatedAt'>, sent: IDayAbsence | null): IRecordAttendance | null {
  if (entry.present === null) {
    return null;
  }
  const needsVersion = absenceOverwriteNeedsVersion(keptAbsence(entry), sent);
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

/** Same absence, or both none. */
export const sameAbsence = (a: IDayAbsence | null, b: IDayAbsence | null): boolean =>
  a === null || b === null ? a === b : a.kind === b.kind && a.part === b.part;
