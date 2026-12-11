'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ICancelHseEvent, ICorrectHseEvent, ICreateHseEvent } from '@chantia/shared';
import { cancelHseEvent, correctHseEvent, createHseEvent, fetchHseEvents } from './hse.api';

export const hseKeys = {
  all: ['hse'] as const,
  events: (worksiteId: string) => [...hseKeys.all, worksiteId] as const,
};

/** In memory only, a minute once the page is left: a report may name the hurt (docs/36 §4, « rien de lu n'est gardé »). */
export function useHseEvents(worksiteId: string, enabled: boolean) {
  return useQuery({ queryKey: hseKeys.events(worksiteId), queryFn: () => fetchHseEvents(worksiteId), enabled, gcTime: 60_000 });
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
