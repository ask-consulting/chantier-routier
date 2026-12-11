import { HSE_LIMITS } from '@chantia/shared';
import { dayOf } from '@/shared/lib/site-day';

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The worksite's clock now, « HH:MM »: the time the form starts at. */
export function siteClock(now: Date): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Africa/Tunis' }).format(now);
}

/**
 * When it happened, as the foreman says it: a site day among the last seven
 * and a time « HH:MM » on the worksite's clock — Tunis, UTC+1 all year since
 * 2009. `null`: a time that is not one.
 */
export function occurredAtOf(day: string, time: string): string | null {
  return TIME.test(time) ? new Date(`${day}T${time}:00+01:00`).toISOString() : null;
}

/** The days offered: today, then back to six days before — the API takes seven at most. */
export const offeredDays = (now: Date): string[] => Array.from({ length: 7 }, (_, back) => dayOf(now, back));

/** A talk's days: today, then back `talkDaysMax` days — both ends included, as `talkDateInRange` takes them. */
export const talkDays = (now: Date): string[] => Array.from({ length: HSE_LIMITS.talkDaysMax + 1 }, (_, back) => dayOf(now, back));
