import { JOURNAL_TEXT_MAX, JournalEntryKind, saysSomething, type IJournalDay, type IJournalEntry, type IJournalFacts } from '@chantia/shared';
import { forget, keep, read } from '@/shared/offline/device-store';
import { SHELVES } from '@/shared/offline/kept-under-rights';

/**
 * A day's page as the phone keeps it for the person offline (docs/19): the
 * facts, the notes and the closing — no photos, no weather, no one's id.
 * One page per worksite, the last read; seven days at most, gone with the
 * account like everything the phone keeps for it.
 */
export interface KeptDay {
  date: string;
  facts: IJournalFacts;
  entries: KeptEntry[];
  closedAt: string | null;
}

export type KeptEntry = Pick<
  IJournalEntry,
  | 'id'
  | 'kind'
  | 'text'
  | 'taskLabel'
  | 'taskDropped'
  | 'correctsEntryId'
  | 'authorLabel'
  | 'notedAt'
  | 'clockAdjusted'
  | 'late'
  | 'withdrawnAt'
  | 'withdrawnByLabel'
  | 'withdrawnReason'
>;

const ENTRY_FIELDS = ['authorLabel', 'clockAdjusted', 'correctsEntryId', 'id', 'kind', 'late', 'notedAt', 'taskDropped', 'taskLabel', 'text', 'withdrawnAt', 'withdrawnByLabel', 'withdrawnReason'];
const FACT_FIELDS = ['absent', 'attendanceValidated', 'deliveries', 'equipment', 'notRecorded', 'present'];
const DAY_FIELDS = ['closedAt', 'date', 'entries', 'facts'];

/** Only what the phone may hold of a page: anything else the API sends is left behind. */
export function keptOf(day: IJournalDay): KeptDay {
  const { present, absent, notRecorded, attendanceValidated, equipment, deliveries } = day.facts;
  return {
    date: day.date,
    facts: { present, absent, notRecorded, attendanceValidated, equipment, deliveries: deliveries.map(({ id, reference }) => ({ id, reference })) },
    entries: day.entries.map(
      ({ id, kind, text, taskLabel, taskDropped, correctsEntryId, authorLabel, notedAt, clockAdjusted, late, withdrawnAt, withdrawnByLabel, withdrawnReason }) => ({
        id,
        kind,
        text,
        taskLabel,
        taskDropped,
        correctsEntryId,
        authorLabel,
        notedAt,
        clockAdjusted,
        late,
        withdrawnAt,
        withdrawnByLabel,
        withdrawnReason,
      }),
    ),
    closedAt: day.closedAt,
  };
}

const ID = /^[A-Za-z0-9-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = new Set<string>(Object.values(JournalEntryKind));
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const fieldsAre = (value: Record<string, unknown>, fields: readonly string[]) => Object.keys(value).sort().join(',') === fields.join(',');
const count = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0;
/** As the API writes them: ISO 8601 in UTC, to the millisecond — and a real instant. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const instant = (value: unknown) => typeof value === 'string' && INSTANT.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;
const short = (value: unknown) => typeof value === 'string' && value.length <= 500;
const orNull = (value: unknown, check: (value: unknown) => boolean) => value === null || check(value);

function isKeptEntry(value: unknown): value is KeptEntry {
  return (
    isObject(value) &&
    fieldsAre(value, ENTRY_FIELDS) &&
    typeof value.id === 'string' &&
    ID.test(value.id) &&
    typeof value.kind === 'string' &&
    KINDS.has(value.kind) &&
    typeof value.text === 'string' &&
    saysSomething(value.text) &&
    value.text.length <= JOURNAL_TEXT_MAX &&
    orNull(value.taskLabel, short) &&
    typeof value.taskDropped === 'boolean' &&
    orNull(value.correctsEntryId, (id) => typeof id === 'string' && ID.test(id)) &&
    short(value.authorLabel) &&
    instant(value.notedAt) &&
    typeof value.clockAdjusted === 'boolean' &&
    typeof value.late === 'boolean' &&
    orNull(value.withdrawnAt, instant) &&
    orNull(value.withdrawnByLabel, short) &&
    orNull(value.withdrawnReason, short)
  );
}

/** A page read back from the phone, as this app writes it: anything else is not shown. */
export function isKeptDay(value: unknown): value is KeptDay {
  if (!isObject(value) || !fieldsAre(value, DAY_FIELDS) || !isObject(value.facts) || !Array.isArray(value.entries)) {
    return false;
  }
  const facts = value.facts;
  return (
    typeof value.date === 'string' &&
    DAY.test(value.date) &&
    orNull(value.closedAt, instant) &&
    fieldsAre(facts, FACT_FIELDS) &&
    count(facts.present) &&
    count(facts.absent) &&
    count(facts.notRecorded) &&
    typeof facts.attendanceValidated === 'boolean' &&
    count(facts.equipment) &&
    Array.isArray(facts.deliveries) &&
    facts.deliveries.every((delivery) => isObject(delivery) && fieldsAre(delivery, ['id', 'reference']) && typeof delivery.id === 'string' && short(delivery.reference)) &&
    value.entries.every(isKeptEntry)
  );
}

const nameOf = (worksiteId: string) => `${SHELVES.journalDay}${worksiteId}`;

/** The page just read online, kept for this worksite — over the one before. */
export async function keepDay(accountId: string, worksiteId: string, day: IJournalDay): Promise<void> {
  if (ID.test(worksiteId)) {
    await keep(accountId, nameOf(worksiteId), keptOf(day));
  }
}

/** The page last read for this worksite, and when — if it is that day's, seven days old at most, and as this app writes it. */
export async function readDay(accountId: string, worksiteId: string, date: string): Promise<{ day: KeptDay; savedAt: number } | null> {
  if (!ID.test(worksiteId)) {
    return null;
  }
  const stored = await read<unknown>(accountId, nameOf(worksiteId));
  return stored && isKeptDay(stored.value) && stored.value.date === date ? { day: stored.value, savedAt: stored.savedAt } : null;
}

/** The worksite's page is no longer this account's to read (403, 404): it leaves the phone at once. */
export async function forgetDay(accountId: string, worksiteId: string): Promise<void> {
  if (ID.test(worksiteId)) {
    await forget(accountId, nameOf(worksiteId));
  }
}
