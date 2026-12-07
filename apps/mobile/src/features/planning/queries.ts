import { ApiError } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { fetchWorksitePlan } from '@/features/worksites/api';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import type { PlanLine } from './model/planning';
import { forgetPlan, keepPlan, readPlan } from './storage';

export const planningKey = (accountId: string, id: string) => ['planning', accountId, id] as const;

/**
 * The planning to read, with `worksite:read` alone: online in full — who made a
 * check included — from the phone without network, as kept. A 404 or a 403
 * erases what was kept: the worksite is no longer this account's to read.
 */
export function usePlanning(accountId: string, id: string) {
  return useQuery({
    queryKey: planningKey(accountId, id),
    queryFn: async (): Promise<Read<PlanLine[]>> => {
      try {
        return await fromApiOrPhone(
          () => fetchWorksitePlan(id),
          (plan) => keepPlan(accountId, id, plan),
          (plan) => plan.tasks as PlanLine[],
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
