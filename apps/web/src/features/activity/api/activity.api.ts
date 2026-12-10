import { ACTIVITY_PAGE, type IActivityPage } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/** One page of a worksite's activity, newest first; `cursor` from the page before, none for the newest. */
export function fetchActivity(worksiteId: string, cursor: string | null): Promise<IActivityPage> {
  const query = new URLSearchParams({ limit: String(ACTIVITY_PAGE.defaultLimit) });
  if (cursor) {
    query.set('cursor', cursor);
  }
  return apiFetch<IActivityPage>(`/worksites/${encodeURIComponent(worksiteId)}/activity?${query.toString()}`);
}
