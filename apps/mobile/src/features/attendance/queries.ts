import type { IAttendanceDay, IRecordAttendance } from '@chantia/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import { attendanceKeys, fetchAttendanceDay, fetchMyWorksites, recordAttendance, validateAttendanceDay } from './api';
import { keepDay, keepWorksites, keptDay, keptWorksites, readDay, readWorksites, type KeptDay, type KeptWorksite } from './offline/storage';

export type { Read } from '@/shared/offline/from-api-or-phone';

export function useMyWorksites(accountId: string) {
  return useQuery({
    queryKey: attendanceKeys.worksites,
    queryFn: (): Promise<Read<KeptWorksite[]>> =>
      fromApiOrPhone(fetchMyWorksites, (list) => keepWorksites(accountId, list), keptWorksites, () => readWorksites(accountId)),
    networkMode: 'always',
  });
}

export function useAttendanceDay(accountId: string, worksiteId: string, date: string) {
  return useQuery({
    queryKey: attendanceKeys.day(worksiteId, date),
    queryFn: (): Promise<Read<KeptDay>> =>
      fromApiOrPhone(
        () => fetchAttendanceDay(worksiteId, date),
        (day) => keepDay(accountId, day),
        keptDay,
        () => readDay(accountId, worksiteId, date),
      ),
    networkMode: 'always',
  });
}

/** A day as the API answered it after a write: shown at once, and kept on the phone. */
export function useShowDay(accountId: string) {
  const queries = useQueryClient();
  return useCallback(
    (day: IAttendanceDay) => {
      queries.setQueryData<Read<KeptDay>>(attendanceKeys.day(day.worksiteId, day.date), { value: keptDay(day), keptAt: null });
      void keepDay(accountId, day);
    },
    [queries, accountId],
  );
}

/** The writes made online only — a correction, the validation — one after the other. */
function useOnlineWrite<T>(accountId: string, worksiteId: string, date: string, write: (input: T) => Promise<IAttendanceDay>) {
  const show = useShowDay(accountId);
  return useMutation({
    scope: { id: `attendance:${worksiteId}:${date}` },
    mutationFn: write,
    onSuccess: show,
  });
}

export function useCorrectAttendance(accountId: string, worksiteId: string, date: string) {
  return useOnlineWrite(accountId, worksiteId, date, ({ workerId, body }: { workerId: string; body: IRecordAttendance }) =>
    recordAttendance(worksiteId, date, workerId, body),
  );
}

export function useValidateDay(accountId: string, worksiteId: string, date: string) {
  return useOnlineWrite(accountId, worksiteId, date, () => validateAttendanceDay(worksiteId, date));
}
