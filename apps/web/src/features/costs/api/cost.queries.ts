'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchFigures, fetchFinances, fetchTaskFinances } from './cost.api';

export const costKeys = {
  all: ['costs'] as const,
  figures: (worksiteId: string) => [...costKeys.all, 'figures', worksiteId] as const,
  finances: (worksiteId: string) => [...costKeys.all, 'finances', worksiteId] as const,
  taskFinances: (worksiteId: string) => [...costKeys.all, 'finances', worksiteId, 'tasks'] as const,
};

export function useFigures(worksiteId: string) {
  return useQuery({ queryKey: costKeys.figures(worksiteId), queryFn: () => fetchFigures(worksiteId) });
}

/** Kept in memory only, like every query of the web app: no amount is ever written to the browser's storage (docs/20). */
export function useFinances(worksiteId: string) {
  return useQuery({ queryKey: costKeys.finances(worksiteId), queryFn: () => fetchFinances(worksiteId) });
}

/** Read only when an alert names a task: the finances carry its id, not its label. */
export function useTaskFinances(worksiteId: string, enabled: boolean) {
  return useQuery({ queryKey: costKeys.taskFinances(worksiteId), queryFn: () => fetchTaskFinances(worksiteId), enabled });
}
