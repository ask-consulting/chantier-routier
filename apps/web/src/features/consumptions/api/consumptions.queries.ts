'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { fetchConsumptions, type ConsumptionQuery } from './consumptions.api';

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
