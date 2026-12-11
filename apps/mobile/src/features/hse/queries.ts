import { HseEventKind, type IHseEvent } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { fetchHseEvents } from './api';

const KINDS: readonly string[] = Object.values(HseEventKind);

/** A kind this phone does not know yet is skipped, never shown as a raw code (as the feed, #629). */
export const knownEvents = (events: readonly IHseEvent[]): IHseEvent[] => events.filter((event) => KINDS.includes(event.kind));

/**
 * The worksite's reports, **in memory only** (docs/36 §4, « rien de lu n'est
 * gardé »): never through `fromApiOrPhone`, never written to the phone, and
 * gone a minute after the screen is left. Offline, nothing is shown.
 */
export function useHseEvents(accountId: string, worksiteId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['hse', accountId, worksiteId],
    queryFn: async ({ signal }) => knownEvents(await fetchHseEvents(worksiteId, signal)),
    enabled,
    gcTime: 60_000,
  });
}
