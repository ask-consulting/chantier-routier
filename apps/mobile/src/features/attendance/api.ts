import { ApiError, type IAttendanceDay, type IAttendancePosition, type IMyWorksite, type IRecordAttendance } from '@chantia/shared';
import { apiClient, underThisSession } from '@/shared/api/http-client';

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

/** A 400 that is the position's alone: each field refused is `position` or under it — the field's name only, never a code. */
export function refusedOnPosition(error: unknown): boolean {
  const fields = error instanceof ApiError && error.status === 400 ? (error.fields ?? []) : [];
  return fields.length > 0 && fields.every(({ field }) => field === 'position' || field.startsWith('position.'));
}

/**
 * The day validated: whoever was not tapped is recorded absent, then the day
 * is locked. `position` left out (the switch off), the request is as before.
 * With one — or `null` — and refused for the position alone, it is sent once
 * more without it: the position never stops a validation (docs/31 §3) — under
 * the same session, or not at all.
 */
export async function validateAttendanceDay(worksiteId: string, date: string, position?: IAttendancePosition | null): Promise<IAttendanceDay> {
  const path = `${dayPath(worksiteId, date)}/validate`;
  if (position === undefined) {
    return (await apiClient.post<IAttendanceDay>(path)).data;
  }
  const session = underThisSession();
  try {
    return (await apiClient.post<IAttendanceDay>(path, { position }, session)).data;
  } catch (error) {
    if (!refusedOnPosition(error)) {
      throw error;
    }
    return (await apiClient.post<IAttendanceDay>(path, undefined, session)).data;
  }
}
