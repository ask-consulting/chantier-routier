'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { cancelExpense, fetchExpenseEquipment, fetchExpenses, fetchExpenseWorkers } from './expense.api';

export const expenseKeys = {
  all: ['expenses'] as const,
  ofWorksite: (worksiteId: string) => [...expenseKeys.all, 'worksite', worksiteId] as const,
  mineOnWorksite: (worksiteId: string) => [...expenseKeys.ofWorksite(worksiteId), 'mine'] as const,
  workers: (worksiteId: string) => [...expenseKeys.ofWorksite(worksiteId), 'workers'] as const,
  equipment: (worksiteId: string, on: string) => [...expenseKeys.ofWorksite(worksiteId), 'equipment', on] as const,
};

/** The advance's picker: asked only once an advance is being entered. */
export function useExpenseWorkers(worksiteId: string, enabled: boolean) {
  return useQuery({
    queryKey: expenseKeys.workers(worksiteId),
    queryFn: () => fetchExpenseWorkers(worksiteId),
    enabled,
  });
}

/** The machine's picker: asked for the day of a fuel or repair expense only. */
export function useExpenseEquipment(worksiteId: string, on: string, enabled: boolean) {
  return useQuery({
    queryKey: expenseKeys.equipment(worksiteId, on),
    queryFn: () => fetchExpenseEquipment(worksiteId, on),
    enabled,
  });
}

export function useExpenses(worksiteId: string, mine = false) {
  return useQuery({
    queryKey: mine ? expenseKeys.mineOnWorksite(worksiteId) : expenseKeys.ofWorksite(worksiteId),
    queryFn: () => fetchExpenses(worksiteId, mine),
  });
}

/** Reads the list again after a refusal too: a 409 means someone cancelled it first. */
export function useCancelExpense(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => cancelExpense(id, { reason }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: expenseKeys.ofWorksite(worksiteId) }),
  });
}
