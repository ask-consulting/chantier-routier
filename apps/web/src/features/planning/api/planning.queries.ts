'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCreation } from '@/shared/api/create-again';
import { useSendOnce } from '@/shared/api/send-once';
import type { IAddWorksiteTask, ICreateTaskLink, IInitializeWorksitePlan, IPlanProposalInput, IUpdateWorksiteTask, IWorksiteTask } from '@chantia/shared';
import {
  addWorksiteTask,
  createPlanFromProposal,
  deleteWorksitePlan,
  deleteWorksiteTask,
  fetchOrganizationPlans,
  fetchPlanProposal,
  fetchPlanTemplates,
  fetchWorksitePlan,
  initializeWorksitePlan,
  updateWorksiteTask,
  createTaskLink,
  deleteTaskLink,
} from './planning.api';

/**
 * A worksite's plan. Exported: « Mes chantiers » reads the same plan, and must
 * read it from the same cache entry, or a change made here leaves it stale.
 */
export const planKey = (worksiteId: string) => ['planning', 'worksite', worksiteId] as const;

/**
 * « Mes chantiers » sums the plan up (progress, phases, next steps): a change to
 * the plan changes that too. A literal, not an import: that feature reads this
 * one, and the two indexes must not import each other.
 */
const MY_WORKSITES = ['my-worksites'] as const;

export function useWorksitePlan(worksiteId: string, enabled = true) {
  return useQuery({
    queryKey: planKey(worksiteId),
    queryFn: () => fetchWorksitePlan(worksiteId),
    enabled,
  });
}

export function usePlanSources(enabled: boolean) {
  const templates = useQuery({
    queryKey: ['planning', 'templates'],
    queryFn: fetchPlanTemplates,
    enabled,
  });
  const organizationPlans = useQuery({
    queryKey: ['planning', 'organization-plans'],
    queryFn: fetchOrganizationPlans,
    enabled,
  });
  return { templates, organizationPlans };
}

export function useInitializeWorksitePlan(worksiteId: string) {
  const queryClient = useQueryClient();
  return useSendOnce({
    mutationFn: (payload: IInitializeWorksitePlan) => initializeWorksitePlan(worksiteId, payload),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: planKey(worksiteId) }),
        queryClient.invalidateQueries({ queryKey: MY_WORKSITES }),
      ]),
  });
}

export function useDeleteWorksitePlan(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteWorksitePlan(worksiteId),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: planKey(worksiteId) }),
        queryClient.invalidateQueries({ queryKey: MY_WORKSITES }),
      ]),
  });
}

export function useUpdateWorksiteTask(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: IUpdateWorksiteTask }) =>
      updateWorksiteTask(id, data),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: planKey(worksiteId) }),
        queryClient.invalidateQueries({ queryKey: MY_WORKSITES }),
      ]),
  });
}

/** A line added by hand: the plan and « Mes chantiers » read again, as for any change. */
export function useAddWorksiteTask(worksiteId: string) {
  const queryClient = useQueryClient();
  return useCreation<IAddWorksiteTask, IWorksiteTask>({
    create: (payload, sendId) => addWorksiteTask(worksiteId, payload, sendId),
    // Not looked for: the plan is read again above the box, where the person sees the line if it is there.
    find: async () => undefined,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: planKey(worksiteId) }),
        queryClient.invalidateQueries({ queryKey: MY_WORKSITES }),
      ]),
    readAgain: () => queryClient.invalidateQueries({ queryKey: planKey(worksiteId) }),
  });
}

/** A line taken off with what is under it: the plan and « Mes chantiers » read again. */
export function useDeleteWorksiteTask(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteWorksiteTask(id),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: planKey(worksiteId) }),
        queryClient.invalidateQueries({ queryKey: MY_WORKSITES }),
      ]),
  });
}

export const proposalKey = (worksiteId: string) => ['planning', 'proposal', worksiteId] as const;

/** The planning proposed from the schedule: read once, kept while the person edits it — never refetched under them. */
export function usePlanProposal(worksiteId: string) {
  return useQuery({ queryKey: proposalKey(worksiteId), queryFn: () => fetchPlanProposal(worksiteId), staleTime: Infinity, refetchOnWindowFocus: false, gcTime: 0 });
}

/** The proposal created: the planning and « Mes chantiers » read again; the proposal is not kept. */
export function useCreatePlanFromProposal(worksiteId: string) {
  const queryClient = useQueryClient();
  return useSendOnce({
    mutationFn: (input: IPlanProposalInput) => createPlanFromProposal(worksiteId, input),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: planKey(worksiteId) }),
        queryClient.invalidateQueries({ queryKey: MY_WORKSITES }),
      ]),
  });
}

/** A link added (docs/33): the plan read again, its arrows and expected dates with it. */
export function useCreateTaskLink(worksiteId: string) {
  const queryClient = useQueryClient();
  return useSendOnce({
    mutationFn: (payload: ICreateTaskLink) => createTaskLink(worksiteId, payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: planKey(worksiteId) }),
  });
}

/** A link taken off: the plan read again. */
export function useDeleteTaskLink(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteTaskLink(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: planKey(worksiteId) }),
  });
}
