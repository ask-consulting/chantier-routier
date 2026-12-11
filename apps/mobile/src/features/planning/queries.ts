import { ApiError } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { fetchWorksitePlan } from '@/features/worksites/api';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import type { Plan } from './model/planning';
import { forgetPlan, keepPlan, planOf, readPlan } from './storage';

/** Under « worksites »: what is sent there — a check, a quantity — reads it again. */
export const planningKey = (accountId: string, id: string) => ['worksites', 'planning', accountId, id] as const;

/**
 * The planning to read — here with `worksite:read` alone, and on the progress
 * screen: one copy kept for both. Online in full — who made a
 * check included — from the phone without network, as kept. A 404 or a 403
 * erases what was kept: the worksite is no longer this account's to read.
 */
export function usePlanning(accountId: string, id: string, enabled = true) {
  return useQuery({
    queryKey: planningKey(accountId, id),
    enabled: Boolean(accountId) && enabled,
    queryFn: async (): Promise<Read<Plan>> => {
      try {
        return await fromApiOrPhone(
          () => fetchWorksitePlan(id),
          (plan) => keepPlan(accountId, id, plan),
          // Online in full — who made a check included; the links only once open.
          (plan) => ({ lines: plan.tasks as Plan['lines'], links: planOf(plan).links }),
          () => readPlan(accountId, id),
        );
      } catch (error) {
        if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
          await forgetPlan(accountId, id);
        }
        throw error;
      }
    },
    networkMode: 'always',
    retry: false,
  });
}
