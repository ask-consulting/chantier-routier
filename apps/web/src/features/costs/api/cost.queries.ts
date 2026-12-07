'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ITaskBudgetUpdate } from '@chantia/shared';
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

/** Budget against actual, task by task (docs/20, screen 2) — amounts, so a minute in memory and no more. */
export function useTaskFinances(worksiteId: string) {
  return useQuery({ queryKey: costKeys.taskFinances(worksiteId), queryFn: () => fetchTaskFinances(worksiteId), gcTime: 60_000 });
}

/**
 * A task's budget set — or a parent's old one taken off, every post `null`.
 * Whatever the answer, the worksite's money is read again, its lines by task
 * with it: saved, a parent's sum and the line's version moved (the next edit
 * would otherwise go at a version gone by); refused as changed meanwhile (409
 * `budgetChanged`) or as given children since (400 `budgetOnParent`), the next
 * try starts from what is there.
 */
export function useSetTaskBudget(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, update }: { taskId: string; update: ITaskBudgetUpdate }) => putTaskBudget(taskId, update),
    // The worksite's money and its lines by task: both under `finances`.
    onSettled: () => queryClient.invalidateQueries({ queryKey: costKeys.finances(worksiteId) }),
  });
}

/** The direction's view: in memory a minute at most, like every amount. */
export function useDirection() {
  return useQuery({ queryKey: costKeys.direction(), queryFn: fetchDirection, gcTime: 60_000 });
}
