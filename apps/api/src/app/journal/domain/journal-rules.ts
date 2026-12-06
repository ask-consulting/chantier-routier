import { createHash } from 'node:crypto';
import { JOURNAL_RANGE_MAX_DAYS } from '@chantia/shared';

/**
 * The day rules of the site journal (docs/19), pure: every clock is given.
 *
 * Tunis keeps UTC+1 all year (no summer time since 2009): a day's bounds are
 * written with that offset.
 */
const TUNIS = 'Africa/Tunis';
const TUNIS_OFFSET = '+01:00';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The day it is in Tunis, `YYYY-MM-DD`. */
export function tunisDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TUNIS }).format(now);
}

/** A real day of the calendar, written `YYYY-MM-DD`. */
export function isCalendarDay(value: string): boolean {
  return DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The day a note is written on (rule 2): the day asked, unless it is still to
 * come. One day ahead — a phone ahead just after midnight — is brought back
 * to today, and said so; further: null, a 400 `inFuture`.
 */
export function writableDay(asked: string, now: Date): { date: string; adjusted: boolean } | null {
  const today = tunisDay(now);
  if (asked <= today) {
    return { date: asked, adjusted: false };
  }
  return asked === addDays(today, 1) ? { date: today, adjusted: true } : null;
}

/**
 * The phone's time, brought within bounds (rule 3): inside the note's day, on
 * Tunis's clock, and never after the server received it. Never refused.
 */
export function boundNotedAt(sent: Date, date: string, receivedAt: Date): { notedAt: Date; adjusted: boolean } {
  const start = Date.parse(`${date}T00:00:00.000${TUNIS_OFFSET}`);
  const end = Math.min(Date.parse(`${addDays(date, 1)}T00:00:00.000${TUNIS_OFFSET}`) - 1, receivedAt.getTime());
  const bounded = Math.max(start, Math.min(sent.getTime(), end));
  return { notedAt: new Date(bounded), adjusted: bounded !== sent.getTime() };
}

/**
 * The days of the list, newest first (docs/19): `to` defaults to today and
 * `from` to 30 days before it; the future is left out. Null when a bound is
 * not a day, `from` is after `to`, or the span passes `JOURNAL_RANGE_MAX_DAYS`.
 */
export function journalDays(from: string | undefined, to: string | undefined, now: Date): string[] | null {
  const today = tunisDay(now);
  const last = to ?? today;
  const first = from ?? addDays(last, -(JOURNAL_RANGE_MAX_DAYS - 1));
  if (!isCalendarDay(first) || !isCalendarDay(last) || first > last) {
    return null;
  }
  if ((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000 + 1 > JOURNAL_RANGE_MAX_DAYS) {
    return null;
  }
  const days: string[] = [];
  for (let day = last < today ? last : today; day >= first; day = addDays(day, -1)) {
    days.push(day);
  }
  return days;
}

/** JSON with every object's keys sorted, at every depth: the same value, the same text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** What a note's request said, as sent — before anything is brought within bounds. */
export interface SentNote {
  /** The day in the address. */
  date: string;
  kind: string;
  text: string;
  taskId: string | null;
  /** In their order. */
  photoFileIds: string[];
  correctsEntryId: string | null;
  notedAt: string;
}

/**
 * The digest a replay is recognised by: SHA-256 of the request as sent, in a
 * canonical form — the same note sent twice gives the same digest, whatever
 * the order of its keys.
 */
export function requestDigest(note: SentNote): string {
  return createHash('sha256').update(canonicalJson(note)).digest('hex');
}
