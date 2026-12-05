import { ApiError, type IAttendanceDay } from '@chantia/shared';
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

/** « jeudi 3 décembre », for the top of the roll call. */
export function dayLabel(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year!, month! - 1, day!)),
  );
}

export function presentCount(day: Pick<IAttendanceDay, 'entries'>): number {
  return day.entries.filter((entry) => entry.present === true).length;
}

/** The same bounds as the API's: a reason is kept with the correction, never blank. */
export const MAX_REASON = 200;

export function reasonError(reason: string): string | null {
  if (reason.trim().length === 0) {
    return 'Indiquez le motif de la correction.';
  }
  if (reason.length > MAX_REASON) {
    return `Le motif tient en ${MAX_REASON} caractères au plus.`;
  }
  return null;
}

const BY_CODE: Record<string, string> = {
  'form.errors.attendanceInFuture': "Ce jour n'est pas encore arrivé : on ne pointe pas à l'avance.",
  'form.errors.taskNotForWorker': "Cette tâche n'est plus celle de l'ouvrier ce jour-là.",
  'form.errors.emptyRollCall': "Personne n'est prévu sur ce chantier ce jour-là.",
  'form.errors.correctionReasonRequired': 'Indiquez le motif de la correction.',
};

/** What a refused or failed roll-call request is, in words. Never the API's own message: it is not for the screen. */
export function attendanceError(error: unknown): string {
  if (error instanceof NetworkError) {
    return error.timedOut
      ? "Le serveur n'a pas répondu à temps : rien n'est enregistré, réessayez."
      : "Pas de réseau : rien n'est enregistré, réessayez une fois connecté.";
  }
  if (error instanceof ApiError) {
    const code = error.fields?.map((field) => field.code).find((candidate) => candidate !== undefined && candidate in BY_CODE);
    if (code) {
      return BY_CODE[code]!;
    }
    if (error.status === 403) {
      return "Ce pointage n'est pas modifiable depuis votre compte.";
    }
    if (error.status === 404) {
      return "Ce chantier n'est plus dans vos chantiers.";
    }
  }
  return "Le pointage n'a pas pu être enregistré.";
}

/** Why the worksites or the day could not be read. Nothing was written: only « try again ». */
export function readError(error: unknown): string {
  if (error instanceof NetworkError) {
    return error.timedOut ? "Le serveur n'a pas répondu à temps." : "Pas de réseau : le pointage s'affichera une fois connecté.";
  }
  if (error instanceof ApiError && error.status === 404) {
    return "Ce chantier n'est plus dans vos chantiers.";
  }
  return "Le pointage n'a pas pu être chargé.";
}
