'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSendOnce } from '@/shared/api/send-once';
import type { IAssignTaskWorker, IAttachWorksiteWorker, ITaskOwnMeasure, IUpdateTaskOwnMeasure, IUpdateWorksiteMembers } from '@chantia/shared';
import {
  assignTaskWorker,
  attachWorksiteWorker,
  detachWorksiteWorker,
  fetchActiveWorkers,
  fetchTaskTeam,
  linkTaskEquipment,
  removeTaskWorker,
  unlinkTaskEquipment,
  fetchAccounts,
  fetchAssignments,
  fetchMembers,
  fetchMyWorksite,
  fetchMyWorksites,
  fetchPlan,
  fetchProfiles,
  setMembers,
  updateTaskProgress,
  markTaskDone,
  reopenTask,
  fetchCompletions,
  giveOwnMeasure,
  changeOwnMeasure,
} from './my-worksites.api';
import { fetchControlChecks } from './control-checks.api';
import { contractKeys } from '@/features/contract';
import { equipmentKeys } from '@/features/equipment';
import { planKey } from '@/features/planning';
import { workerKeys } from '@/features/workers';

const ROOT = ['my-worksites'] as const;
/** The planning lives in the planning feature's cache too: both must refresh. */
const PLANNING = ['planning'] as const;

/** Disabled until there is a session: signed out, the list would only answer 401. */
export const useMyWorksites = (enabled = true) =>
  useQuery({ queryKey: ROOT, queryFn: fetchMyWorksites, enabled });

export const useMyWorksite = (id: string | null) =>
  useQuery({
    queryKey: [...ROOT, id],
    queryFn: () => fetchMyWorksite(id ?? ''),
    enabled: id !== null,
  });

/** The planning feature's cache entry: a change made there shows here at once. */
export const usePlan = (worksiteId: string) =>
  useQuery({ queryKey: planKey(worksiteId), queryFn: () => fetchPlan(worksiteId) });

export const useMembers = (worksiteId: string) =>
  useQuery({
    queryKey: [...ROOT, worksiteId, 'members'],
    queryFn: () => fetchMembers(worksiteId),
  });

export const useAccounts = (enabled: boolean) =>
  useQuery({ queryKey: [...ROOT, 'accounts'], queryFn: fetchAccounts, enabled });

export const useAssignments = (worksiteId: string, enabled: boolean) =>
  useQuery({
    // Under the equipment feature's keys, so a booking made there refreshes this list.
    queryKey: [...equipmentKeys.assignments(), 'worksite', worksiteId],
    queryFn: () => fetchAssignments(worksiteId),
    enabled,
  });

/**
 * A line's progress, with the one read before (`previousProgress`): changed
 * since by someone else, the API refuses it (409 `progressChanged`) rather than
 * write over theirs. Whatever the answer, the worksite and its plan are read
 * again — saved, to show the sums; refused, to start from what is there.
 */
export function useUpdateProgress() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, progress, previousProgress }: { taskId: string; progress: number; previousProgress: number }) =>
      updateTaskProgress(taskId, { progress, previousProgress }),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ROOT }),
        queryClient.invalidateQueries({ queryKey: PLANNING }),
      ]),
  });
}

/**
 * The box « faite » (docs/27). Whatever the answer, the worksite and its plan
 * are read again — marked, to show the sums; refused, to start from what is
 * there — and the line's history with them.
 */
export function useMarkDone() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, clientId, basedOn }: { taskId: string; clientId: string; basedOn: string | null }) => markTaskDone(taskId, { clientId, basedOn }),
    onSettled: () => readAgain(queryClient),
  });
}

/** Reopened with a reason, against the latest event read: online only. */
export function useReopenTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, reason, basedOn }: { taskId: string; reason: string; basedOn: string | null }) => reopenTask(taskId, { reason, basedOn }),
    onSettled: () => readAgain(queryClient),
  });
}

/**
 * A task's own quantity, given (`POST`) or changed (`PATCH`). Whatever the
 * answer, the worksite, its plan and the task's shares are read again.
 */
export function useOwnMeasure() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: { taskId: string; give: ITaskOwnMeasure } | { taskId: string; change: IUpdateTaskOwnMeasure }) =>
      'give' in change ? giveOwnMeasure(change.taskId, change.give) : changeOwnMeasure(change.taskId, change.change),
    onSettled: () => Promise.all([readAgain(queryClient), queryClient.invalidateQueries({ queryKey: contractKeys.all })]),
  });
}

/** A line's history, read when asked for. */
export const useCompletions = (taskId: string, enabled: boolean) =>
  useQuery({ queryKey: [...PLANNING, 'completions', taskId], queryFn: () => fetchCompletions(taskId), enabled });

const readAgain = (queryClient: ReturnType<typeof useQueryClient>) =>
  Promise.all([queryClient.invalidateQueries({ queryKey: ROOT }), queryClient.invalidateQueries({ queryKey: PLANNING })]);

export function useSetMembers(worksiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (members: IUpdateWorksiteMembers['members']) => setMembers(worksiteId, members),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ROOT }),
  });
}

export const useProfiles = (enabled: boolean) =>
  useQuery({ queryKey: ['access-profiles'], queryFn: fetchProfiles, enabled });

export const useTaskTeam = (worksiteId: string) =>
  useQuery({
    queryKey: [...ROOT, worksiteId, 'task-team'],
    queryFn: () => fetchTaskTeam(worksiteId),
  });

export const useActiveWorkers = (enabled: boolean) =>
  useQuery({ queryKey: [...workerKeys.all, 'active'], queryFn: fetchActiveWorkers, enabled });

/** Every change to who works on a task, or on the worksite itself: they all refresh the same list. */
export function useTaskTeamChanges(worksiteId: string) {
  const queryClient = useQueryClient();
  const onSuccess = () =>
    queryClient.invalidateQueries({ queryKey: [...ROOT, worksiteId, 'task-team'] });
  return {
    assignWorker: useSendOnce({
      mutationFn: ({ taskId, data }: { taskId: string; data: IAssignTaskWorker }) =>
        assignTaskWorker(taskId, data),
      onSuccess,
    }),
    removeWorker: useMutation({ mutationFn: removeTaskWorker, onSuccess }),
    linkEquipment: useSendOnce({
      mutationFn: ({ taskId, bookingId }: { taskId: string; bookingId: string }) =>
        linkTaskEquipment(taskId, bookingId),
      onSuccess,
    }),
    unlinkEquipment: useMutation({ mutationFn: unlinkTaskEquipment, onSuccess }),
    attachWorker: useSendOnce({
      mutationFn: (data: IAttachWorksiteWorker) => attachWorksiteWorker(worksiteId, data),
      onSuccess,
    }),
    detachWorker: useMutation({ mutationFn: detachWorksiteWorker, onSuccess }),
  };
}

/** A control line's checks, read when asked for; read again after a check, its photos' links with them. */
export const controlChecksKey = (taskId: string) => [...PLANNING, 'control-checks', taskId] as const;
export const useControlChecks = (taskId: string, enabled: boolean) =>
  useQuery({ queryKey: controlChecksKey(taskId), queryFn: () => fetchControlChecks(taskId), enabled });

/** After a check, or a refusal: the worksite, its plan — progress and latest check — and the line's history read again. */
export function useReadAgainAfterCheck() {
  const queryClient = useQueryClient();
  return (taskId: string) => Promise.all([readAgain(queryClient), queryClient.invalidateQueries({ queryKey: controlChecksKey(taskId) })]);
}
