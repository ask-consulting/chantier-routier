import { apiFetch } from '@/shared/api/http-client';
import type { IJournalDay, IJournalDaySummary } from '../model/contract';

/** The journal endpoints, and the only place they live. Plain functions; the hooks are in `journal.queries.ts`. */

/** The last 31 days, empty ones included, the latest first. */
export function fetchJournalDays(worksiteId: string): Promise<IJournalDaySummary[]> {
  return apiFetch<IJournalDaySummary[]>(`/worksites/${encodeURIComponent(worksiteId)}/journal`);
}

/** A day's page: an empty day is an empty page, never a 404. */
export function fetchJournalDay(worksiteId: string, date: string): Promise<IJournalDay> {
  return apiFetch<IJournalDay>(`/worksites/${encodeURIComponent(worksiteId)}/journal/${encodeURIComponent(date)}`);
}
