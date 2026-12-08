import type { IMyWorksite } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import { fetchCompletions, fetchWorksite, fetchWorksiteContract, fetchWorksiteCosts, fetchWorksiteFigures, fetchWorksites, worksiteKeys } from './api';
import { deadlineOf, type Deadline } from './model/deadline';
import { keepDeadline, kept, keepWorksite, keepWorksiteList, readDeadline, readWorksite, readWorksiteList } from './storage';

export function useWorksites(accountId: string) {
  return useQuery({
    queryKey: worksiteKeys.list(accountId),
    queryFn: (): Promise<Read<IMyWorksite[]>> =>
      fromApiOrPhone(fetchWorksites, (list) => keepWorksiteList(accountId, list), (list) => list.map(kept), () => readWorksiteList(accountId)),
    networkMode: 'always',
  });
}

export function useWorksite(accountId: string, id: string) {
  return useQuery({
    queryKey: worksiteKeys.one(accountId, id),
    queryFn: (): Promise<Read<IMyWorksite>> =>
      fromApiOrPhone(() => fetchWorksite(id), (worksite) => keepWorksite(accountId, worksite), kept, () => readWorksite(accountId, id)),
    networkMode: 'always',
  });
}

/**
 * The market's time to complete: three facts of its sheet, kept on the phone
 * like the worksite — never an amount. Asked only with `contract:read` on the
 * worksite.
 */
export function useDeadline(accountId: string, id: string, enabled: boolean) {
  return useQuery({
    queryKey: worksiteKeys.deadline(accountId, id),
    // The sheet is cut down to its three facts before anything is kept.
    queryFn: (): Promise<Read<Deadline | null>> =>
      fromApiOrPhone(
        async () => deadlineOf(await fetchWorksiteContract(id)),
        (deadline) => keepDeadline(accountId, id, deadline),
        (deadline) => deadline,
        () => readDeadline(accountId, id),
      ),
    networkMode: 'always',
    enabled,
  });
}

/**
 * The costs: online only, in memory a minute after the screen closes, never on
 * the phone. Used only by the Costs tab, which exists only with `budget:read`
 * on the worksite: without it, nothing asks.
 */
export function useWorksiteCosts(accountId: string, id: string) {
  return useQuery({
    queryKey: worksiteKeys.costs(accountId, id),
    queryFn: () => fetchWorksiteCosts(id),
    networkMode: 'online',
    gcTime: 60_000,
  });
}

/** The quantities, like the costs: online only, a minute in memory, never on the phone. */
export function useWorksiteFigures(accountId: string, id: string) {
  return useQuery({
    queryKey: worksiteKeys.figures(accountId, id),
    queryFn: () => fetchWorksiteFigures(id),
    networkMode: 'online',
    gcTime: 60_000,
  });
}

/**
 * A line's history, read when asked for: names and reasons, so like the
 * quantities — online only, a minute in memory, never on the phone.
 */
export function useCompletions(accountId: string, taskId: string, latest: string | null) {
  return useQuery({
    queryKey: worksiteKeys.completions(accountId, taskId, latest),
    queryFn: () => fetchCompletions(taskId),
    networkMode: 'online',
    gcTime: 60_000,
  });
}
