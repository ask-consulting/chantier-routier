'use client';

import { useQuery } from '@tanstack/react-query';
import type { IWorkerRate } from '@chantia/shared';
import { apiFetch } from './http-client';

/**
 * A worker's current rate, from `GET /payroll/rates` under `payroll:read`
 * (docs/21). The rate is pay — it spans every worksite — so `GET /workers` no
 * longer carries it.
 */
export type PayrollRate = IWorkerRate;

export const payrollRatesKey = ['payroll', 'rates'] as const;

/**
 * The workers' rates — asked only when `enabled`, which each screen sets from
 * `payroll:read` itself: without it, no request leaves. A minute in memory, no
 * more, like every pay.
 */
export function usePayrollRates(enabled: boolean) {
  return useQuery({
    queryKey: payrollRatesKey,
    queryFn: () => apiFetch<PayrollRate[]>('/payroll/rates'),
    enabled,
    gcTime: 60_000,
  });
}

/** A worker's rate in what was read: a number, null for « to set », undefined when not read or not there. */
export function rateOf(rates: readonly PayrollRate[] | undefined, workerId: string): number | null | undefined {
  return rates?.find((line) => line.workerId === workerId)?.hourlyRate;
}
