import type { IAttendanceDay, IRecordAttendance } from '@chantia/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { NetworkError } from '@/shared/api/http-client';
import { attendanceKeys, fetchAttendanceDay, fetchMyWorksites, recordAttendance, validateAttendanceDay } from './api';
import { keepDay, keepWorksites, keptDay, keptWorksites, readDay, readWorksites, type KeptDay, type KeptWorksite } from './offline/storage';

/** What the screen shows, and when it was read when it comes from the phone rather than the API. */
export interface Read<T> {
  value: T;
  /** `null`: just answered by the API. */
  keptAt: number | null;
}

/**
 * From the API, kept on the phone as it comes; without network, what was kept
 * last. Run even offline (`networkMode: 'always'`): that is when the phone's
 * copy is wanted.
 */
async function fromApiOrPhone<T, K>(fetch: () => Promise<T>, keepIt: (value: T) => Promise<void>, reduce: (value: T) => K, readIt: () => Promise<{ value: K; savedAt: number } | null>): Promise<Read<K>> {
  try {
    const value = await fetch();
    await keepIt(value);
    return { value: reduce(value), keptAt: null };
  } catch (error) {
    const stored = error instanceof NetworkError ? await readIt() : null;
    if (stored) {
      return { value: stored.value, keptAt: stored.savedAt };
    }
    throw error;
  }
}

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
