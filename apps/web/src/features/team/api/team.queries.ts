'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type IAttendanceDay, type IRecordAttendance } from '@chantia/shared';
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

export function useAttendanceDay(worksiteId: string | null, date: string) {
  return useQuery({
    queryKey: attendanceKeys.day(worksiteId ?? '', date),
    queryFn: () => fetchAttendanceDay(worksiteId!, date),
    enabled: worksiteId !== null,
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
