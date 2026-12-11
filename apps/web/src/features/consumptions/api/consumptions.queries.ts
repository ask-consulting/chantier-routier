'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { IRecordConsumption } from '@chantia/shared';
import { cancelConsumption, fetchConsumptions, replaceConsumption, type ConsumptionQuery } from './consumptions.api';

export const consumptionKeys = {
  all: ['consumptions'] as const,
  worksite: (worksiteId: string) => [...consumptionKeys.all, worksiteId] as const,
  list: (worksiteId: string, query: ConsumptionQuery) => [...consumptionKeys.worksite(worksiteId), query.from, query.to, query.taskId ?? null] as const,
};

/** Asked only for a period the route reads (`enabled`); the last answer stays shown while the next one comes. */
export function useConsumptions(worksiteId: string, query: ConsumptionQuery, enabled: boolean) {
  return useQuery({
    queryKey: consumptionKeys.list(worksiteId, query),
    queryFn: () => fetchConsumptions(worksiteId, query),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** The worksite's lines read again whatever the answer: a refusal may mean the line changed in between. */
export function useCancelConsumption(worksiteId: string, id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => cancelConsumption(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: consumptionKeys.worksite(worksiteId) }),
  });
}

export function useReplaceConsumption(worksiteId: string, id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: IRecordConsumption) => replaceConsumption(id, data),
    onSettled: () => queryClient.invalidateQueries({ queryKey: consumptionKeys.worksite(worksiteId) }),
  });
}
