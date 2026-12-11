'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { IPayrollSettings, IValidatePayrollLine } from '@chantia/shared';
import { saveBlob } from '@/shared/lib/save-blob';
import { exportFileName } from '../model/charge-rate';
import { closePayrollMonth, fetchPayrollExport, fetchPayrollMonth, fetchPayrollSettings, fetchPayStatement, savePayrollSettings, validatePayrollLine } from './payroll.api';

export const payrollKeys = {
  all: ['payroll'] as const,
  month: (month: string) => [...payrollKeys.all, month] as const,
  statement: (month: string, workerId: string) => [...payrollKeys.month(month), workerId] as const,
  settings: () => ['payroll-settings'] as const,
};

/** In memory only, like every query of the web app: no pay is ever written to the browser's storage (docs/21). */
export function usePayrollMonth(month: string) {
  // A minute in memory once the screen is left, no more: pay does not linger.
  return useQuery({ queryKey: payrollKeys.month(month), queryFn: () => fetchPayrollMonth(month), gcTime: 60_000 });
}

export function usePayStatement(month: string, workerId: string) {
  return useQuery({ queryKey: payrollKeys.statement(month, workerId), queryFn: () => fetchPayStatement(month, workerId), gcTime: 60_000 });
}

/** Read again whatever the answer: a refusal means the month changed. */
export function useClosePayrollMonth(month: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => closePayrollMonth(month),
    onSettled: () => queryClient.invalidateQueries({ queryKey: payrollKeys.month(month) }),
  });
}

/** Read the month again whatever the answer: validated, or refused because the pay moved — the new amount is on the page. */
export function useValidatePayrollLine(month: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ workerId, body }: { workerId: string; body: IValidatePayrollLine }) => validatePayrollLine(month, workerId, body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: payrollKeys.month(month) }),
  });
}

export function usePayrollSettings(enabled: boolean) {
  return useQuery({ queryKey: payrollKeys.settings(), queryFn: fetchPayrollSettings, enabled, gcTime: 60_000 });
}

/** Saved: the settings and every month read again — an open month shows the current rate. */
export function useSavePayrollSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: IPayrollSettings) => savePayrollSettings(body),
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: payrollKeys.settings() }), queryClient.invalidateQueries({ queryKey: payrollKeys.all })]),
  });
}

/** The export writes its trace on the server: the month is read again whatever the answer, to show it. */
export function useExportPayrollMonth(month: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // Saved here, and nothing returned: the mutation never keeps the file (docs/34 §5, nothing kept).
    // A month that is not one is neither asked nor saved.
    mutationFn: async (): Promise<void> => {
      const name = exportFileName(month);
      saveBlob(await fetchPayrollExport(month), name);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: payrollKeys.month(month) }),
  });
}
