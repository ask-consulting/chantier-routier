import { JournalEntryKind, JournalWeather } from '../enums/journal.enums';

/*
 * The site journal, step 1 — the page of the day (docs/19). The routes (API):
 * - GET  /worksites/:worksiteId/journal?from=&to=      journal:read  → IJournalDaySummary[]
 *        every day of the span, empty ones included, newest first, no future day;
 *        without from/to: the last JOURNAL_RANGE_MAX_DAYS days
 * - GET  /worksites/:worksiteId/journal/:date          journal:read  → IJournalDay (an empty day: an empty page, never 404)
 * - PUT  /worksites/:worksiteId/journal/:date/weather  journal:write IJournalWeatherUpdate → 200 IJournalDay
 * - POST /worksites/:worksiteId/journal/:date/entries  journal:write ICreateJournalEntry → 201 IJournalEntry;
 *                                                      200 with the same note when its clientId was already recorded
 * - POST /journal-entries/:id/withdraw                 journal:write IWithdrawJournalEntry → 200 IJournalEntry
 * - POST /worksites/:worksiteId/journal/:date/close    journal:close → 200 IJournalDay
 * No DELETE, no PATCH on a note. A worksite out of reach answers 404.
 * `:date` is `YYYY-MM-DD`, a day on Tunis's clock.
 */

/** The day's weather, as set on the page. */
export interface IJournalWeather {
  weather: JournalWeather | null;
  /** A day lost to bad weather: counted for an extension of the deadline later. It changes nothing in the roll call. */
  badWeatherDay: boolean;
  /** Required when `badWeatherDay` is true; saying something, `JOURNAL_REASON_MAX` at most. */
  badWeatherReason: string | null;
}

export interface IJournalWeatherUpdate extends IJournalWeather {
  /** The version read with the page. Changed meanwhile: 409 `weatherChanged`, to read the page again. */
  version: number;
}

/** What the application already knows of the day, worked out at each read — never typed in. */
export interface IJournalFacts {
  present: number;
  absent: number;
  /** People expected that day and not yet in the roll call. */
  notRecorded: number;
  attendanceValidated: boolean;
  /** Equipment assigned that day. */
  equipment: number;
  deliveries: { id: string; reference: string }[];
}

/** A photo of a note, with a short-lived signed link: read the page again for a fresh one. */
export interface IJournalPhoto {
  fileId: string;
  url: string;
  expiresAt: string;
}

/** A note. Never edited and never deleted: withdrawn, with its reason, and still shown, struck out. */
export interface IJournalEntry {
  id: string;
  /** `YYYY-MM-DD`. */
  date: string;
  kind: JournalEntryKind;
  /** 1 to `JOURNAL_TEXT_MAX` characters, saying something. */
  text: string;
  taskId: string | null;
  taskLabel: string | null;
  /** The task sent is no longer one of the worksite's: the note is kept without it. */
  taskDropped: boolean;
  /** `JOURNAL_PHOTOS_MAX` at most. */
  photos: IJournalPhoto[];
  correctsEntryId: string | null;
  authorId: string;
  /** Their name as it read when they wrote it (`namedAuthor`). */
  authorLabel: string;
  /** The phone's time, brought within bounds: in the note's day, never after `receivedAt`. */
  notedAt: string;
  /** The date or `notedAt` was brought within bounds: the phone's clock was wrong. */
  clockAdjusted: boolean;
  /** The server's time: it alone is authoritative. */
  receivedAt: string;
  /** Received after the day was closed: added, and marked, changing nothing else. */
  late: boolean;
  withdrawnAt: string | null;
  withdrawnByLabel: string | null;
  withdrawnReason: string | null;
}

/** The page of one day. */
export interface IJournalDay extends IJournalWeather {
  worksiteId: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** 0 while the weather was never set; one more at each change. */
  version: number;
  facts: IJournalFacts;
  /** By `notedAt`, then `receivedAt`; withdrawn ones included. */
  entries: IJournalEntry[];
  closedAt: string | null;
  closedByLabel: string | null;
}

export interface ICreateJournalEntry {
  kind: JournalEntryKind;
  text: string;
  taskId?: string | null;
  /** Files sent beforehand as `journal_photo`, to the same worksite, by the author. */
  photoFileIds?: string[];
  /** A note of the same worksite and the same day; a withdrawn one may be corrected too. */
  correctsEntryId?: string | null;
  /** ISO 8601, the phone's time. Never refused unless it is not a date: brought within bounds. */
  notedAt: string;
  /** Chosen when the note is taken: sent again after a cut, it gives back the same note. */
  clientId?: string | null;
}

export interface IWithdrawJournalEntry {
  /** Saying something, `JOURNAL_REASON_MAX` at most. */
  reason: string;
}

/** One line of the list of days. */
export interface IJournalDaySummary {
  date: string;
  weather: JournalWeather | null;
  badWeatherDay: boolean;
  /** Withdrawn notes not counted. */
  entryCount: number;
  incidentCount: number;
  lateCount: number;
  closedAt: string | null;
}

/** The codes of the journal's refusals: a message key each, read by the screens. */
export const JOURNAL_ERRORS = {
  /** 400; `field` names what. */
  invalid: 'form.errors.invalid',
  /** 400: reading a day still to come. */
  inFuture: 'journal.errors.inFuture',
  /** 409: weather, withdrawal or closing on a closed day. */
  dayClosed: 'journal.errors.dayClosed',
  /** 409: the weather changed since the page was read — read it again. */
  weatherChanged: 'journal.errors.weatherChanged',
  /** 409. */
  alreadyWithdrawn: 'journal.errors.alreadyWithdrawn',
  /** 403: withdrawing another's note without `journal:close`. */
  notYours: 'journal.errors.notYours',
  /** 409: that `clientId` was used for another note. */
  clientIdTaken: 'journal.errors.clientIdTaken',
  /** 409: a photo already on another note. */
  photoTaken: 'journal.errors.photoTaken',
  /** 400 on `photoFileIds`: unknown or purged — send the photo again. */
  photoGone: 'journal.errors.photoGone',
} as const;
