import { ApiError, HseEventKind, type ICancelHseEvent, type ICorrectHseEvent, type IHseEvent } from '@chantia/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { MY_ACCESS_KEY } from '@/features/session/use-permission';
import { useOnlyThisScope, type HseScope } from './rights';
import { cancelHseEvent, correctHseEvent, fetchHseEvents, fetchSafetyTalks } from './api';

const KINDS: readonly string[] = Object.values(HseEventKind);

/** A kind this phone does not know yet is skipped, never shown as a raw code (as the feed, #629). */
export const knownEvents = (events: readonly IHseEvent[]): IHseEvent[] => events.filter((event) => KINDS.includes(event.kind));

/**
 * The worksite's reports, **in memory only** (docs/36 §4, « rien de lu n'est
 * gardé »): never through `fromApiOrPhone`, never written to the phone, and
 * gone a minute after the screen is left. Offline, nothing is shown.
 */
export const hseEventsKey = (accountId: string, worksiteId: string) => ['hse', accountId, worksiteId] as const;

export function useHseEvents(accountId: string, worksiteId: string, scope: HseScope | null) {
  const events = useQuery({
    queryKey: [...hseEventsKey(accountId, worksiteId), scope],
    queryFn: async ({ signal }) => knownEvents(await fetchHseEvents(worksiteId, signal)),
    enabled: scope !== null,
    gcTime: 60_000,
  });
  useOnlyThisScope(hseEventsKey(accountId, worksiteId), scope, events.failureReason);
  return events;
}

export const hseTalksKey = (accountId: string, worksiteId: string) => ['hse', accountId, 'talks', worksiteId] as const;

/** The worksite's safety talks, page by page back in time: in memory only, as the reports. */
export function useSafetyTalks(accountId: string, worksiteId: string, scope: HseScope | null) {
  const talks = useInfiniteQuery({
    queryKey: [...hseTalksKey(accountId, worksiteId), scope],
    queryFn: ({ pageParam, signal }) => fetchSafetyTalks(worksiteId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: scope !== null,
    gcTime: 60_000,
  });
  useOnlyThisScope(hseTalksKey(accountId, worksiteId), scope, talks.failureReason);
  return talks;
}

/** Refused: this account may no longer do it — its rights are read again, and the screen follows them. */
const rereadIfRefused = (queries: QueryClient) => (error: Error) => {
  if (error instanceof ApiError && error.status === 403) {
    void queries.invalidateQueries({ queryKey: MY_ACCESS_KEY });
  }
};

/** Cancelling a report, online only; the list is read again whatever the answer — another may have cancelled it first. */
export function useCancelHseEvent(accountId: string, worksiteId: string, eventId: string) {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (body: ICancelHseEvent) => cancelHseEvent(worksiteId, eventId, body),
    // What was sent leaves the memory with the form.
    gcTime: 0,
    onError: rereadIfRefused(queries),
    networkMode: 'always',
    onSettled: () => queries.invalidateQueries({ queryKey: hseEventsKey(accountId, worksiteId) }),
  });
}

/** Correcting a report, online only; the list is read again whatever the answer — a 409 says it changed in between. */
export function useCorrectHseEvent(accountId: string, worksiteId: string, eventId: string) {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (body: ICorrectHseEvent) => correctHseEvent(worksiteId, eventId, body),
    gcTime: 0,
    onError: rereadIfRefused(queries),
    networkMode: 'always',
    onSettled: () => queries.invalidateQueries({ queryKey: hseEventsKey(accountId, worksiteId) }),
  });
}
