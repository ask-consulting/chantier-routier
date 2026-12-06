/**
 * The journal's contract, as docs/19 (#236) fixes it, for reading — until the
 * back puts it in `@chantia/shared`: same names, same values. Then this file
 * goes and the imports point there.
 */
export enum JournalWeather {
  SUNNY = 'sunny',
  CLOUDY = 'cloudy',
  RAIN = 'rain',
  STORM = 'storm',
  WIND = 'wind',
  HEAT = 'heat',
}

export enum JournalEntryKind {
  WORK_DONE = 'work_done',
  INCIDENT = 'incident',
  VISIT = 'visit',
  NOTE = 'note',
}

export const JOURNAL_RANGE_MAX_DAYS = 31;

export interface IJournalWeather {
  weather: JournalWeather | null;
  badWeatherDay: boolean;
  badWeatherReason: string | null;
}

export interface IJournalFacts {
  present: number;
  absent: number;
  notRecorded: number;
  attendanceValidated: boolean;
  equipment: number;
  deliveries: { id: string; reference: string }[];
}

export interface IJournalPhoto {
  fileId: string;
  url: string;
  expiresAt: string;
}

export interface IJournalEntry {
  id: string;
  date: string;
  kind: JournalEntryKind;
  text: string;
  taskId: string | null;
  taskLabel: string | null;
  taskDropped: boolean;
  photos: IJournalPhoto[];
  correctsEntryId: string | null;
  authorId: string;
  authorLabel: string;
  notedAt: string;
  clockAdjusted: boolean;
  receivedAt: string;
  late: boolean;
  withdrawnAt: string | null;
  withdrawnByLabel: string | null;
  withdrawnReason: string | null;
}

export interface IJournalDay extends IJournalWeather {
  worksiteId: string;
  date: string;
  version: number;
  facts: IJournalFacts;
  entries: IJournalEntry[];
  closedAt: string | null;
  closedByLabel: string | null;
}

export interface IJournalDaySummary {
  date: string;
  weather: JournalWeather | null;
  badWeatherDay: boolean;
  entryCount: number;
  incidentCount: number;
  lateCount: number;
  closedAt: string | null;
}
