'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSendOnce } from '@/shared/api/send-once';
import { savedNothing } from '@/shared/lib/request-id';
import type { IUpdateWorker } from '@chantia/shared';
import { isStaleEdit } from '@/shared/api/stale-edit';
import { payrollRatesKey } from '@/shared/api/payroll-rates';
import {
  createWorker,
  deleteWorker,
  fetchWorkers,
  updateWorker,
  type WorkerListParams,
} from './worker.api';
import { workerKeys } from './worker.keys';

/**
 * The React-facing side of the worker endpoints.
 *
 * **Every write goes through a mutation defined here, and that mutation owns
 * its invalidation.** All three touch the list — a create adds a row, an edit
 * can rename or deactivate one, a delete removes one from view — so all three
 * invalidate `workerKeys.all`.
 *
 * `placeholderData` keeps the previous page on screen while a filter is
 * applied, so typing a name does not blink the table away between keystrokes.
 */

export function useWorkers(params?: WorkerListParams) {
  return useQuery({
    queryKey: workerKeys.list(params),
    queryFn: () => fetchWorkers(params),
    placeholderData: (previous) => previous,
  });
}

/**
 * The workers, and their rates with them: the rate is read on its own route
 * (`GET /payroll/rates`), so a worker written leaves both stale. Kept from
 * before, a drawer reopened would start on the old rate.
 */
const readAgain = (queryClient: ReturnType<typeof useQueryClient>) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: workerKeys.all }),
    queryClient.invalidateQueries({ queryKey: payrollRatesKey }),
  ]);

export function useCreateWorker() {
  const queryClient = useQueryClient();
  return useSendOnce({
    mutationFn: createWorker,
    onSuccess: () => readAgain(queryClient),
    // It may be there: the list says so before anyone enters it again.
    onError: (error) => {
      if (!savedNothing(error)) {
        void readAgain(queryClient);
      }
    },
  });
}

export function useUpdateWorker() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: IUpdateWorker }) => updateWorker(id, data),
    onSuccess: () => readAgain(queryClient),
    // Refused as out of date: fetched again, so reopening shows the latest.
    onError: (error) => {
      if (isStaleEdit(error)) {
        void readAgain(queryClient);
      }
    },
  });
}

export function useDeleteWorker() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteWorker,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workerKeys.all }),
  });
}
