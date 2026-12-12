'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Permission } from '@chantia/shared';
import { useAccessSettled, usePermission } from '@/features/auth';
import { useForgetContracts } from '@/shared/lib/use-forget-contracts';
import { cancelExpense, fetchExpenseEquipment, fetchExpenses, fetchExpenseWorkers, fetchPayableContracts } from './expense.api';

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

/** Every contract read, of any worksite: refreshed after a payment, which changes what is paid. */
export const CONTRACTS_KEY = ['subcontracts'] as const;

/**
 * The contracts a subcontracting payment may name: asked for that kind only,
 * by whoever may read them there, once the rights are read. The same key as
 * the contracts' own page: one reading for both, refreshed by either.
 */
export function usePayableContracts(worksiteId: string, allowed: boolean, enabled: boolean) {
  const queryKey = [...CONTRACTS_KEY, 'worksite', worksiteId];
  const settled = useAccessSettled();
  const seesMoney = usePermission(Permission.BUDGET_READ, worksiteId);
  useForgetContracts({ reads: allowed || !settled, seesMoney: seesMoney || !settled });
  return useQuery({ queryKey, queryFn: () => fetchPayableContracts(worksiteId), enabled: enabled && allowed && settled });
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
