import { ApiError, HseEventKind, type ICancelHseEvent, type ICloseHseEvent, type ICorrectHseEvent, type IHseEvent, type IWithdrawHseAction } from '@chantia/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MY_ACCESS_KEY } from '@/features/session/use-permission';
import { useOnlyThisScope, type HseScope } from './rights';
import { cancelHseEvent, closeHseEvent, correctHseEvent, fetchHseEvents, fetchSafetyTalks, markHseActionDone, withdrawHseAction } from './api';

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

/** A report changed online only; the list is read again whatever the answer — another may have changed it first. */
export function useHseWrite<Body>(accountId: string, worksiteId: string, write: (body: Body) => Promise<void>) {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: write,
    // What was sent leaves the memory with the form.
    gcTime: 0,
    // Refused: this account may no longer do it — its rights are read again, and the screen follows them.
    onError: (error) => {
      if (error instanceof ApiError && error.status === 403) {
        void queries.invalidateQueries({ queryKey: MY_ACCESS_KEY });
      }
    },
    networkMode: 'always',
    onSettled: () => queries.invalidateQueries({ queryKey: hseEventsKey(accountId, worksiteId) }),
  });
}

export const useCancelHseEvent = (accountId: string, worksiteId: string, eventId: string) =>
  useHseWrite<ICancelHseEvent>(accountId, worksiteId, (body) => cancelHseEvent(worksiteId, eventId, body));
export const useCorrectHseEvent = (accountId: string, worksiteId: string, eventId: string) =>
  useHseWrite<ICorrectHseEvent>(accountId, worksiteId, (body) => correctHseEvent(worksiteId, eventId, body));
export const useCloseHseEvent = (accountId: string, worksiteId: string, eventId: string) =>
  useHseWrite<ICloseHseEvent>(accountId, worksiteId, (body) => closeHseEvent(worksiteId, eventId, body));
export const useHseActionDone = (accountId: string, worksiteId: string, eventId: string, actionId: string) =>
  useHseWrite<void>(accountId, worksiteId, () => markHseActionDone(worksiteId, eventId, actionId));
export const useWithdrawHseAction = (accountId: string, worksiteId: string, eventId: string, actionId: string) =>
  useHseWrite<IWithdrawHseAction>(accountId, worksiteId, (body) => withdrawHseAction(worksiteId, eventId, actionId, body));
