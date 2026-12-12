'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useListPages } from '@/shared/api/list-pages';
import { agrees, readsAs, useCreation } from '@/shared/api/create-again';
import type { ICreateWorker, IUpdateWorker, IWorker } from '@chantia/shared';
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
 * `useListPages` keeps the previous rows on screen while a filter is
 * applied, so typing a name does not blink the table away between keystrokes.
 */

export function useWorkers(params?: WorkerListParams) {
  return useListPages(workerKeys.list(params), (page) => fetchWorkers({ ...params, page }));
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

/** One of this name — and of this trade, when one was given —, active or not. */
async function findWorker(sent: ICreateWorker): Promise<IWorker | undefined> {
  const { items } = await fetchWorkers({ search: sent.name, limit: 100 });
  return items.find((worker) => readsAs(sent.name, worker.name) && agrees(sent.qualification, worker.qualification));
}

export function useCreateWorker() {
  const queryClient = useQueryClient();
  return useCreation<ICreateWorker, IWorker>({
    create: createWorker,
    find: findWorker,
    onSuccess: () => readAgain(queryClient),
    readAgain: () => readAgain(queryClient),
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
