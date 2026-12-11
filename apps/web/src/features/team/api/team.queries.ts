'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, daysBefore, worked, type IAttendanceDay, type IRecordAttendance, type LikeYesterdayTap } from '@chantia/shared';
import {
  fetchAttendanceDay,
  fetchRateHistory,
  fetchWorker,
  fetchWorkerMonth,
  recordAttendance,
  validateAttendanceDay,
} from './team.api';
import { attendanceKeys, memberKeys } from './team.keys';

/**
 * Each write answers with the whole day, so the cache takes it as it is
 * rather than refetching: the screen shows what the server kept — the
 * deduced task, the lock — the moment the answer arrives.
 */

/** A worker's month; asked only for a month that is one (`isMonth`). */
export function useWorkerMonth(worksiteId: string, workerId: string, month: string | null) {
  return useQuery({
    queryKey: attendanceKeys.workerMonth(worksiteId, workerId, month ?? ''),
    queryFn: () => fetchWorkerMonth(worksiteId, workerId, month!),
    enabled: month !== null,
  });
}

/**
 * One day's roll call. `brief`: read for another screen (the safety report's
 * team) — kept apart, under the day's key so its invalidation reaches it, and
 * dropped a minute after that screen closes: the names and rates of a day do
 * not stay in memory for a screen that only needed the names.
 */
export function useAttendanceDay(worksiteId: string | null, date: string, { brief = false }: { brief?: boolean } = {}) {
  const day = attendanceKeys.day(worksiteId ?? '', date);
  return useQuery({
    queryKey: brief ? [...day, 'brief'] : day,
    queryFn: () => fetchAttendanceDay(worksiteId!, date),
    enabled: worksiteId !== null,
    ...(brief ? { gcTime: 60_000 } : {}),
  });
}

export function useRecordAttendance(worksiteId: string, date: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ workerId, payload }: { workerId: string; payload: IRecordAttendance }) =>
      recordAttendance(worksiteId, date, workerId, payload),
    onSuccess: (day: IAttendanceDay) =>
      queryClient.setQueryData(attendanceKeys.day(worksiteId, date), day),
    // Changed meanwhile (a leave set at the office): the day read again, as it stands now.
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey: attendanceKeys.day(worksiteId, date) });
      }
    },
  });
}

/**
 * « Comme hier »: the last day someone was present on, among the seven before
 * `date` (docs/02 §3.4) — read one day at a time, nearest first, and no
 * further once found. `null`: none worked. Asked only while the day is open.
 */
export function useSourceDay(worksiteId: string, date: string, enabled: boolean) {
  return useQuery({
    queryKey: attendanceKeys.sourceDay(worksiteId, date),
    queryFn: async (): Promise<IAttendanceDay | null> => {
      for (const day of daysBefore(date)) {
        const read = await fetchAttendanceDay(worksiteId, day);
        if (worked(read)) {
          return read;
        }
      }
      return null;
    },
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** How « comme hier » went: how many were tapped present, how many refused. */
export interface LikeYesterdayResult {
  done: number;
  failed: number;
}

/**
 * Fills in « comme hier »: one PUT per worker, one after the other — the
 * route takes one row. A refusal leaves the others: the ones sent stay
 * tapped, and the screen says how many failed. The day is read again after.
 */
export function useFillLikeYesterday(worksiteId: string, date: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (taps: readonly LikeYesterdayTap[]): Promise<LikeYesterdayResult> => {
      let failed = 0;
      for (const tap of taps) {
        try {
          await recordAttendance(worksiteId, date, tap.workerId, { present: true, ...(tap.taskId ? { taskId: tap.taskId } : {}) });
        } catch {
          failed += 1;
        }
      }
      return { done: taps.length - failed, failed };
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: attendanceKeys.day(worksiteId, date) }),
  });
}

export function useValidateAttendanceDay(worksiteId: string, date: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => validateAttendanceDay(worksiteId, date),
    onSuccess: (day: IAttendanceDay) =>
      queryClient.setQueryData(attendanceKeys.day(worksiteId, date), day),
  });
}

export function useWorker(id: string) {
  return useQuery({ queryKey: memberKeys.detail(id), queryFn: () => fetchWorker(id) });
}

/** Rates are money: only fetched for somebody who may read budgets. */
export function useRateHistory(id: string, enabled: boolean) {
  return useQuery({
    queryKey: memberKeys.rateHistory(id),
    queryFn: () => fetchRateHistory(id),
    enabled,
  });
}
