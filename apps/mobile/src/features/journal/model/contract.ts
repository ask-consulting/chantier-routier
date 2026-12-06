/**
 * The journal's contract, as docs/19 (#236) fixes it — until the back puts it
 * in @chantia/shared: same names, same values, then this file goes and the
 * imports point there. Only what the phone's queue needs.
 */
export enum JournalEntryKind {
  WORK_DONE = 'work_done',
  INCIDENT = 'incident',
  VISIT = 'visit',
  NOTE = 'note',
}

export const JOURNAL_TEXT_MAX = 2_000;
export const JOURNAL_PHOTOS_MAX = 6;

export interface ICreateJournalEntry {
  kind: JournalEntryKind;
  text: string;
  taskId?: string | null;
  photoFileIds?: string[];
  correctsEntryId?: string | null;
  notedAt: string;
  clientId?: string | null;
}

/** What the queue reads of a note taken: the rest of `IJournalEntry` is the page's. */
export interface IJournalEntry {
  id: string;
  date: string;
  late: boolean;
  clockAdjusted: boolean;
  taskDropped: boolean;
}

export const JOURNAL_ERRORS = {
  invalid: 'form.errors.invalid',
  inFuture: 'journal.errors.inFuture',
  notYours: 'journal.errors.notYours',
  clientIdTaken: 'journal.errors.clientIdTaken',
  photoTaken: 'journal.errors.photoTaken',
  photoGone: 'journal.errors.photoGone',
} as const;
