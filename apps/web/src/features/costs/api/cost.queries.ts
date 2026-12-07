'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { COST_ERRORS, type ITaskBudgetUpdate } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { fetchDirection, fetchFigures, fetchFinances, fetchTaskFinances, putTaskBudget } from './cost.api';

export const costKeys = {
  all: ['costs'] as const,
  figures: (worksiteId: string) => [...costKeys.all, 'figures', worksiteId] as const,
  finances: (worksiteId: string) => [...costKeys.all, 'finances', worksiteId] as const,
  taskFinances: (worksiteId: string) => [...costKeys.all, 'finances', worksiteId, 'tasks'] as const,
  direction: () => [...costKeys.all, 'direction'] as const,
};

export function useFigures(worksiteId: string) {
  return useQuery({ queryKey: costKeys.figures(worksiteId), queryFn: () => fetchFigures(worksiteId) });
}

/** Kept in memory only, like every query of the web app: no amount is ever written to the browser's storage (docs/20). */
export function useFinances(worksiteId: string) {
  // A minute in memory once the screen is left, no more: amounts do not linger.
  return useQuery({ queryKey: costKeys.finances(worksiteId), queryFn: () => fetchFinances(worksiteId), gcTime: 60_000 });
}

/** Budget against actual, task by task (docs/20, screen 2). */
export function useTaskFinances(worksiteId: string) {
  return useQuery({ queryKey: costKeys.taskFinances(worksiteId), queryFn: () => fetchTaskFinances(worksiteId) });
}

/**
 * A task's budget set. Refused as changed meanwhile (409 `budgetChanged`):
 * the lines are read again, so the next try starts from the version there.
 * Whatever the answer, the worksite's money is read again too.
 */
export function useSetTaskBudget(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, update }: { taskId: string; update: ITaskBudgetUpdate }) => putTaskBudget(taskId, update),
    onError: (error) => {
      // Changed meanwhile, or the line given children since: the lines are read again either way.
      if (error instanceof ApiError && (error.fields ?? []).some((field) => field.code === COST_ERRORS.budgetChanged || field.code === COST_ERRORS.budgetOnParent)) {
        void queryClient.invalidateQueries({ queryKey: costKeys.taskFinances(worksiteId) });
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: costKeys.finances(worksiteId), exact: true }),
  });
}

/** The direction's view: in memory a minute at most, like every amount. */
export function useDirection() {
  return useQuery({ queryKey: costKeys.direction(), queryFn: fetchDirection, gcTime: 60_000 });
}
