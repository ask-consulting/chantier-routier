'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ICancelReimbursement, IRecordReimbursement } from '@chantia/shared';
import { payrollKeys } from '@/features/payroll';
import { cancelReimbursement, fetchBalance, fetchBalances, recordReimbursement } from './reimbursements.api';

export const reimbursementKeys = {
  all: ['reimbursements'] as const,
  balances: () => [...reimbursementKeys.all, 'balances'] as const,
  balance: (userId: string) => [...reimbursementKeys.all, 'balances', userId] as const,
};

/** Money owed to people: in memory only, a minute once the screen is left — as the pay (docs/21). */
export function useBalances(enabled = true) {
  return useQuery({ queryKey: reimbursementKeys.balances(), queryFn: fetchBalances, gcTime: 60_000, enabled });
}

export function useBalance(userId: string) {
  return useQuery({ queryKey: reimbursementKeys.balance(userId), queryFn: () => fetchBalance(userId), gcTime: 60_000 });
}

/**
 * Paid back, or refused: the balances are read again either way — a refusal
 * (`overOwed`, `monthClosed`) says they changed. The pay too: one paid back
 * through it changes a month's lines.
 */
function useReadAgain() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([queryClient.invalidateQueries({ queryKey: reimbursementKeys.all }), queryClient.invalidateQueries({ queryKey: payrollKeys.all })]);
}

export function useRecordReimbursement() {
  const readAgain = useReadAgain();
  return useMutation({ mutationFn: (body: IRecordReimbursement) => recordReimbursement(body), onSettled: readAgain });
}

export function useCancelReimbursement() {
  const readAgain = useReadAgain();
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: ICancelReimbursement }) => cancelReimbursement(id, body), onSettled: readAgain });
}
