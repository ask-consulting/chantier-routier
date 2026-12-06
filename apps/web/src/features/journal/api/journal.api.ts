import { apiFetch } from '@/shared/api/http-client';
import type { IJournalDay, IJournalDaySummary, IJournalWeatherUpdate } from '@chantia/shared';

/** The journal endpoints, and the only place they live. Plain functions; the hooks are in `journal.queries.ts`. */

/** The days of a span (`JOURNAL_RANGE_MAX_DAYS` at most), empty ones included, the latest first. */
export function fetchJournalDays(worksiteId: string, span: { from: string; to: string }): Promise<IJournalDaySummary[]> {
  const query = new URLSearchParams(span).toString();
  return apiFetch<IJournalDaySummary[]>(`/worksites/${encodeURIComponent(worksiteId)}/journal?${query}`);
}

/** A day's page: an empty day is an empty page, never a 404. */
export function fetchJournalDay(worksiteId: string, date: string): Promise<IJournalDay> {
  return apiFetch<IJournalDay>(`/worksites/${encodeURIComponent(worksiteId)}/journal/${encodeURIComponent(date)}`);
}

/** The day's weather, replacing what was read with the page: `version` says which. Online only. */
export function putJournalWeather(worksiteId: string, date: string, body: IJournalWeatherUpdate): Promise<IJournalDay> {
  return apiFetch<IJournalDay>(`/worksites/${encodeURIComponent(worksiteId)}/journal/${encodeURIComponent(date)}/weather`, { method: 'PUT', data: body });
}

/** Closes the day: from then on, only late notes are added. Once. */
export function closeJournalDay(worksiteId: string, date: string): Promise<IJournalDay> {
  return apiFetch<IJournalDay>(`/worksites/${encodeURIComponent(worksiteId)}/journal/${encodeURIComponent(date)}/close`, { method: 'POST', data: {} });
}
