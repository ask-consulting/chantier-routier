import type { IAttendanceDay, IMyWorksite, IRecordAttendance } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';

export const attendanceKeys = {
  worksites: ['my-worksites'] as const,
  day: (worksiteId: string, date: string) => ['attendance', worksiteId, date] as const,
};

const dayPath = (worksiteId: string, date: string) =>
  `/worksites/${encodeURIComponent(worksiteId)}/attendance/${encodeURIComponent(date)}`;

/** The worksites under way or upcoming the person works on. */
export async function fetchMyWorksites(): Promise<IMyWorksite[]> {
  return (await apiClient.get<IMyWorksite[]>('/my-worksites')).data;
}

/** The roll call of a day: everybody expected on the worksite, recorded or not. */
export async function fetchAttendanceDay(worksiteId: string, date: string): Promise<IAttendanceDay> {
  return (await apiClient.get<IAttendanceDay>(dayPath(worksiteId, date))).data;
}

/** One worker present or absent. The API answers with the whole day, as it kept it. */
export async function recordAttendance(
  worksiteId: string,
  date: string,
  workerId: string,
  body: IRecordAttendance,
  signal?: AbortSignal,
): Promise<IAttendanceDay> {
  return (await apiClient.put<IAttendanceDay>(`${dayPath(worksiteId, date)}/workers/${encodeURIComponent(workerId)}`, body, { signal })).data;
}

/** The day validated: whoever was not tapped is recorded absent, then the day is locked. */
export async function validateAttendanceDay(worksiteId: string, date: string): Promise<IAttendanceDay> {
  return (await apiClient.post<IAttendanceDay>(`${dayPath(worksiteId, date)}/validate`)).data;
}
