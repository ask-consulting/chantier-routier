'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForgetWhenDenied } from '@/shared/lib/use-forget-when-denied';
import type { ICancelHseEvent, ICloseHseEvent, ICorrectHseEvent, ICreateHseAction, ICreateHseEvent, ICreateSafetyTalk } from '@chantia/shared';
import { addHseAction, cancelHseEvent, closeHseEvent, correctHseEvent, createHseEvent, createSafetyTalk, fetchHseEvents, fetchHseOwners, fetchHseTeam, fetchSafetyTalks, markHseActionDone } from './hse.api';

export const hseKeys = {
  all: ['hse'] as const,
  events: (worksiteId: string) => [...hseKeys.all, worksiteId] as const,
  /** The reports themselves, apart by what the account reads: all of them (`hse:read`), or its own. */
  list: (worksiteId: string, reads: boolean) => [...hseKeys.all, worksiteId, 'list', reads ? 'all' : 'own'] as const,
  /** Under the reports' key: a write read again invalidates it too — an owner gone from the worksite drops off the list. */
  owners: (worksiteId: string) => [...hseKeys.all, worksiteId, 'owners'] as const,
  /** Under the reports' key too: the worksite's safety, read again together. */
  talks: (worksiteId: string) => [...hseKeys.all, worksiteId, 'talks'] as const,
  /** Apart by what the account reads, as the reports. */
  talkPages: (worksiteId: string, reads: boolean) => [...hseKeys.all, worksiteId, 'talks', reads ? 'all' : 'own'] as const,
  /** Under the reports' key: read again after a send — a refusal (`victimNotOnWorksite`) may mean the team changed. */
  team: (worksiteId: string, date: string) => [...hseKeys.all, worksiteId, 'team', date] as const,
};

interface HseRights {
  reports: boolean;
  reads: boolean;
}

/**
 * In memory only, a minute once the page is left: a report may name the hurt
 * (docs/36 §4, « rien de lu n'est gardé »). The whole list and the account's
 * own are two entries: the screen goes from one to the other with the right,
 * and what was read under `hse:read` is forgotten with it.
 */
export function useHseEvents(worksiteId: string, { reports, reads }: HseRights) {
  useForgetWhenDenied(hseKeys.list(worksiteId, true), reads);
  return useQuery({ queryKey: hseKeys.list(worksiteId, reads), queryFn: () => fetchHseEvents(worksiteId), enabled: reports || reads, gcTime: reads ? 60_000 : 0 });
}

/** The list read again whatever the answer: a refusal may mean the team changed. */
export function useCreateHseEvent(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ICreateHseEvent) => createHseEvent(worksiteId, body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: hseKeys.events(worksiteId) }),
  });
}

/** Read again whatever the answer: a 409 `stale` means the report changed in between. */
export function useCorrectHseEvent(worksiteId: string, eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ICorrectHseEvent) => correctHseEvent(worksiteId, eventId, body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: hseKeys.events(worksiteId) }),
  });
}

export function useCancelHseEvent(worksiteId: string, eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ICancelHseEvent) => cancelHseEvent(worksiteId, eventId, body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: hseKeys.events(worksiteId) }),
  });
}

/** Read while the action form is open, dropped as soon as it closes (`gcTime: 0`): the ids name owners, never kept. */
/**
 * Whom an accident may name: read while the report form is open, dropped as
 * soon as it closes (`gcTime: 0`) — names, served `no-store`, never kept.
 */
export function useHseTeam(worksiteId: string, date: string, enabled: boolean) {
  return useQuery({ queryKey: hseKeys.team(worksiteId, date), queryFn: () => fetchHseTeam(worksiteId, date), enabled, gcTime: 0, staleTime: 0 });
}

export function useHseOwners(worksiteId: string, enabled: boolean) {
  return useQuery({ queryKey: hseKeys.owners(worksiteId), queryFn: () => fetchHseOwners(worksiteId), enabled, gcTime: 0, staleTime: 0 });
}

/** The list read again whatever the answer: `actions` and `state` are worked out by the API. */
export function useAddHseAction(worksiteId: string, eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ICreateHseAction) => addHseAction(worksiteId, eventId, body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: hseKeys.events(worksiteId) }),
  });
}

export function useMarkHseActionDone(worksiteId: string, eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (actionId: string) => markHseActionDone(worksiteId, eventId, actionId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: hseKeys.events(worksiteId) }),
  });
}

export function useCloseHseEvent(worksiteId: string, eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ICloseHseEvent) => closeHseEvent(worksiteId, eventId, body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: hseKeys.events(worksiteId) }),
  });
}

/** The talks, page by page going back; in memory only, a minute once the page is left — a list of people (docs/36 §5.7). Two entries, as the reports. */
export function useSafetyTalks(worksiteId: string, { reports, reads }: HseRights) {
  useForgetWhenDenied(hseKeys.talkPages(worksiteId, true), reads);
  return useInfiniteQuery({
    queryKey: hseKeys.talkPages(worksiteId, reads),
    queryFn: ({ pageParam }) => fetchSafetyTalks(worksiteId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: reports || reads,
    gcTime: reads ? 60_000 : 0,
  });
}

/** The list read again whatever the answer: a refusal may mean the team changed. */
export function useCreateSafetyTalk(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ICreateSafetyTalk) => createSafetyTalk(worksiteId, body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: hseKeys.talks(worksiteId) }),
  });
}
