'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { cancelExpense, fetchExpenses } from './expense.api';

export const expenseKeys = {
  all: ['expenses'] as const,
  ofWorksite: (worksiteId: string) => [...expenseKeys.all, 'worksite', worksiteId] as const,
};

export function useExpenses(worksiteId: string) {
  return useQuery({ queryKey: expenseKeys.ofWorksite(worksiteId), queryFn: () => fetchExpenses(worksiteId) });
}

/** Reads the list again after a refusal too: a 409 means someone cancelled it first. */
export function useCancelExpense(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => cancelExpense(id, { reason }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: expenseKeys.ofWorksite(worksiteId) }),
  });
}
