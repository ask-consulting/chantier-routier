import { JOURNAL_WEATHER_LABELS, JournalEntryKind, type IJournalDay, type JournalWeather, type Locale } from '@chantia/shared';
import { translate } from '@/shared/i18n/i18n';
import { formatDay } from './day';

/**
 * All the report may say (docs/38 §1) — a closed list: the text leaves the
 * company. No amount, no one's name, no absence, nothing of a bad-weather
 * claim, no delivery's reference: numbers only.
 */
export interface ReportFacts {
  worksite: string;
  date: string;
  weather: JournalWeather | null;
  /** Null while the roll call is not validated: the number may still change. */
  present: number | null;
  equipment: number;
  deliveries: number;
}

export interface ReportNote {
  id: string;
  text: string;
  /** Another note on the page corrects it: said beside it, so it is not ticked as it stands. */
  corrected: boolean;
}

export const reportFacts = (day: IJournalDay, worksite: string): ReportFacts => ({
  worksite,
  date: day.date,
  weather: day.weather,
  present: day.facts.attendanceValidated ? day.facts.present : null,
  equipment: day.facts.equipment,
  deliveries: day.facts.deliveries.length,
});

/** The notes one may add: the work done, not withdrawn. Never an incident, a visit nor a remark. */
export function reportNotes(day: IJournalDay): ReportNote[] {
  const live = day.entries.filter((entry) => entry.withdrawnAt === null);
  return live
    .filter((entry) => entry.kind === JournalEntryKind.WORK_DONE)
    .map(({ id, text }) => ({ id, text, corrected: live.some((other) => other.correctsEntryId === id) }));
}

/**
 * Whether the page, read again when the text is about to leave, no longer says
 * what it was made from: a figure of it changed, or a note ticked was
 * withdrawn or corrected since. Anything else added to the page changes nothing.
 */
export function reportOutdated(before: IJournalDay, after: IJournalDay, ticked: readonly string[]): boolean {
  const figures = (day: IJournalDay) => JSON.stringify(reportFacts(day, ''));
  const chosen = (day: IJournalDay) => JSON.stringify(reportNotes(day).filter((note) => ticked.includes(note.id)));
  return figures(before) !== figures(after) || chosen(before) !== chosen(after);
}

/** The only place the text is made, in the language chosen for who reads it. */
export function reportText(facts: ReportFacts, notes: readonly ReportNote[], locale: Locale): string {
  const line = (key: string, values: Record<string, string | number> = {}) => translate(locale, `dayReport.text.${key}`, values);
  const figures = [
    facts.weather === null ? null : line('weather', { weather: JOURNAL_WEATHER_LABELS[facts.weather][locale] }),
    facts.present === null ? null : line('present', { number: facts.present }),
    facts.equipment === 0 ? null : line('equipment', { number: facts.equipment }),
    facts.deliveries === 0 ? null : line('deliveries', { number: facts.deliveries }),
  ].filter((one) => one !== null);
  return [
    [facts.worksite, formatDay(facts.date, locale)],
    figures,
    notes.length === 0 ? [] : [line('work'), ...notes.map((note) => `- ${note.text.trim()}`)],
  ]
    .filter((part) => part.length > 0)
    .map((part) => part.join('\n'))
    .join('\n\n');
}
