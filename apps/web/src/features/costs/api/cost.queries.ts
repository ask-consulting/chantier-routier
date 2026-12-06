'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchCostSummary, fetchProgressSummary } from './cost.api';

export const costKeys = {
  all: ['costs'] as const,
  progress: (worksiteId: string) => [...costKeys.all, 'progress', worksiteId] as const,
  money: (worksiteId: string) => [...costKeys.all, 'money', worksiteId] as const,
};

export function useProgressSummary(worksiteId: string) {
  return useQuery({ queryKey: costKeys.progress(worksiteId), queryFn: () => fetchProgressSummary(worksiteId) });
}

/** Kept in memory only, like every query of the web app: no amount is ever written to the browser's storage (docs/20). */
export function useCostSummary(worksiteId: string) {
  return useQuery({ queryKey: costKeys.money(worksiteId), queryFn: () => fetchCostSummary(worksiteId) });
}
