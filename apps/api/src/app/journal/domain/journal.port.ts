import type { IJournalDaySummary, IJournalEntry, IJournalFacts, IJournalWeather, JournalEntryKind } from '@chantia/shared';

/** A note as stored: its photos by file, their links signed by the handler. */
export type JournalEntryRow = Omit<IJournalEntry, 'photos'> & { photoFileIds: string[] };

/** A day's own row: absent until its first weather, note or closing. */
export interface JournalDayRow extends IJournalWeather {
  id: string;
  version: number;
  closedAt: Date | null;
  closedByLabel: string | null;
}

/** Who acts: the caller's account, from the token — never from a body. */
export interface JournalActor {
  id: string;
  label: string;
}

export interface NewJournalEntry {
  organizationId: string;
  worksiteId: string;
  /** The day it is on, brought within bounds. */
  date: string;
  kind: JournalEntryKind;
  text: string;
  taskId: string | null;
  taskDropped: boolean;
  photoFileIds: string[];
  correctsEntryId: string | null;
  author: JournalActor;
  notedAt: Date;
  clockAdjusted: boolean;
  receivedAt: Date;
  clientId: string | null;
  requestDigest: string | null;
}

/** What the withdrawal reads of a note. */
export interface JournalEntryFacts {
  worksiteId: string;
  authorId: string;
  dayClosed: boolean;
  withdrawn: boolean;
}

/** A photo as the author may attach it: their journal photo of this worksite, and whether a note holds it. */
export interface JournalPhotoFile {
  id: string;
  taken: boolean;
}

/** The site journal, scoped to the caller's company by the tenant filter (docs/09). */
export interface JournalPort {
  findDay(worksiteId: string, date: string): Promise<JournalDayRow | null>;
  /** Sorted by `notedAt`, then `receivedAt`; withdrawn ones included. */
  findEntries(worksiteId: string, date: string): Promise<JournalEntryRow[]>;
  findEntry(id: string): Promise<JournalEntryRow | null>;
  facts(worksiteId: string, date: string): Promise<IJournalFacts>;
  /** One line per day asked, empty days included, in the order asked. */
  summaries(worksiteId: string, days: readonly string[]): Promise<IJournalDaySummary[]>;

  /** The note under that key in the caller's company, with who wrote it where, and what was sent. */
  findByClientId(clientId: string): Promise<{ entry: JournalEntryRow; worksiteId: string; authorId: string; requestDigest: string | null } | null>;
  taskOnWorksite(taskId: string, worksiteId: string): Promise<boolean>;
  /** A note of that worksite and that day. */
  entryOnDay(entryId: string, worksiteId: string, date: string): Promise<boolean>;
  /** The files among `ids` that are journal photos of the worksite, sent by `authorId`. */
  photoFiles(ids: readonly string[], worksiteId: string, authorId: string): Promise<JournalPhotoFile[]>;
  /** Writes the note, its day if it has none, and its photos. `late` when the day was closed. */
  createEntry(entry: NewJournalEntry): Promise<JournalEntryRow>;

  entryFacts(id: string): Promise<JournalEntryFacts | null>;
  /** Null when it was withdrawn meanwhile, or its day closed. */
  withdraw(id: string, by: JournalActor, reason: string, at: Date): Promise<JournalEntryRow | null>;
  /** `changed` when the version is not the one given, `closed` when the day is. */
  setWeather(organizationId: string, worksiteId: string, date: string, weather: IJournalWeather, version: number): Promise<'done' | 'changed' | 'closed'>;
  /** False when the day was closed already. */
  close(organizationId: string, worksiteId: string, date: string, by: JournalActor, at: Date): Promise<boolean>;
}

export const JOURNAL_PORT = Symbol('JournalPort');
