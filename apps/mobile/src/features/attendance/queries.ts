import type { IAttendanceDay, IRecordAttendance } from '@chantia/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { attendanceKeys, fetchAttendanceDay, fetchMyWorksites, recordAttendance, validateAttendanceDay } from './api';

export function useMyWorksites() {
  return useQuery({ queryKey: attendanceKeys.worksites, queryFn: fetchMyWorksites });
}

export function useAttendanceDay(worksiteId: string, date: string) {
  return useQuery({ queryKey: attendanceKeys.day(worksiteId, date), queryFn: () => fetchAttendanceDay(worksiteId, date) });
}

/**
 * The writes of one day, one after the other: each answers with the whole
 * day, and the last answer is the last write — never an older day landing
 * after a newer one.
 */
function useDayWrite<T>(worksiteId: string, date: string, write: (input: T) => Promise<IAttendanceDay>) {
  const queries = useQueryClient();
  return useMutation({
    scope: { id: `attendance:${worksiteId}:${date}` },
    mutationFn: write,
    onSuccess: (day) => queries.setQueryData(attendanceKeys.day(worksiteId, date), day),
  });
}

export function useRecordAttendance(worksiteId: string, date: string) {
  return useDayWrite(worksiteId, date, ({ workerId, body }: { workerId: string; body: IRecordAttendance }) =>
    recordAttendance(worksiteId, date, workerId, body),
  );
}

export function useValidateDay(worksiteId: string, date: string) {
  return useDayWrite(worksiteId, date, () => validateAttendanceDay(worksiteId, date));
}
