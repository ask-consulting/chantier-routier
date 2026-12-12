import { AbsenceKind, AbsencePart, ApiError, type IAttendanceDay, type IDayAbsence } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';

/** The worksites' clock: every day of the roll call is a day in Tunisia, wherever the phone is set. */
export const SITE_TIME_ZONE = 'Africa/Tunis';

/**
 * The day it is on the worksite, `YYYY-MM-DD`. Without the time-zone data
 * (an engine built without it), Tunisia's own offset: UTC+1 all year, no
 * summer time since 2009.
 */
export function siteDay(now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: SITE_TIME_ZONE }).format(now);
  } catch {
    return new Date(now.getTime() + 3600 * 1000).toISOString().slice(0, 10);
  }
}

/** « jeudi 3 décembre », for the top of the roll call — in the app's language. */
export function dayLabel(date: string, locale: 'fr' | 'ar' = 'fr'): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-TN' : 'fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year!, month! - 1, day!)),
  );
}

export function presentCount(day: Pick<IAttendanceDay, 'entries'>): number {
  return day.entries.filter((entry) => entry.present === true).length;
}

/** The same bounds as the API's: a reason is kept with the correction, never blank. */
export const MAX_REASON = 200;

/**
 * Why a reason is refused, as a message key (said with `{ max: MAX_REASON }`):
 * the screen says it in the app's language.
 */
export function reasonError(reason: string): string | null {
  if (reason.trim().length === 0) {
    return 'attendance.errors.reasonRequired';
  }
  if (reason.length > MAX_REASON) {
    return 'attendance.errors.reasonTooLong';
  }
  return null;
}

/** A leave, paid or not: said on the roll call even while the reasons are not shown. */
export const isLeave = (absence: IDayAbsence | null | undefined): boolean => absence?.kind === AbsenceKind.PAID_LEAVE || absence?.kind === AbsenceKind.UNPAID_LEAVE;

/** The same reason, for the same part of the day. */
export const sameAbsence = (one: IDayAbsence | null | undefined, other: IDayAbsence | null | undefined): boolean => Boolean(one && other && one.kind === other.kind && one.part === other.part);

/** A leave « present » would take off: a whole day of it. Half a day stays. */
export const leaveAtStake = (absence: IDayAbsence | null | undefined): boolean => isLeave(absence) && absence?.part === AbsencePart.FULL;

const BY_CODE: Record<string, string> = {
  'form.errors.attendanceInFuture': 'attendance.errors.inFuture',
  'form.errors.taskNotForWorker': 'attendance.errors.taskNotForWorker',
  'form.errors.emptyRollCall': 'attendance.errors.emptyRollCall',
  'form.errors.correctionReasonRequired': 'attendance.errors.reasonRequired',
  'form.errors.stale': 'attendance.errors.changedAtOffice',
};

/** Refused because the row changed since it was read — on `absence` when a leave is what would go. */
export const isStale = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 409 && (error.fields?.some((field) => field.code === 'form.errors.stale') ?? false);

/**
 * What a refused or failed roll-call request is, as a message key — never a
 * sentence, so that a refusal kept in the queue is said in the language of
 * the day it is read. Never the API's own message: it is not for the screen.
 * « Nothing is recorded » without network is said of what never left; what may
 * have been done (`perhapsDone`) is the screen's to settle, by reading the day.
 */
export function attendanceError(error: unknown): string {
  if (error instanceof NetworkError) {
    return 'attendance.errors.offline';
  }
  if (error instanceof ApiError) {
    // A leave the office set on the day, changed with an old copy: said as such, so the foreman asks the office.
    if (error.fields?.some((field) => field.code === 'form.errors.stale' && field.field === 'absence')) {
      return 'attendance.errors.leaveAtOffice';
    }
    const code = error.fields?.map((field) => field.code).find((candidate) => candidate !== undefined && candidate in BY_CODE);
    if (code) {
      return BY_CODE[code]!;
    }
    if (error.status === 403) {
      return 'attendance.errors.notEditable';
    }
    if (error.status === 404) {
      return 'attendance.errors.worksiteGone';
    }
  }
  return 'attendance.errors.failed';
}

/** Why the worksites or the day could not be read, as a message key. Nothing was written: only « try again ». */
export function readError(error: unknown): string {
  if (error instanceof NetworkError) {
    return error.timedOut ? 'attendance.read.timeout' : 'attendance.read.offline';
  }
  if (error instanceof ApiError && error.status === 404) {
    return 'attendance.errors.worksiteGone';
  }
  return 'attendance.read.failed';
}
