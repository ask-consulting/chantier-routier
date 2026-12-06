import type {
  IAttendanceDay,
  IRateChange,
  IRecordAttendance,
  IWorker,
  IWorkerAttendanceMonth,
} from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/**
 * The roll call and a worker's file — plain functions, no React. The hooks
 * that cache them are in `team.queries.ts`.
 */

const dayPath = (worksiteId: string, date: string) => `/worksites/${worksiteId}/attendance/${date}`;

export function fetchAttendanceDay(worksiteId: string, date: string): Promise<IAttendanceDay> {
  return apiFetch<IAttendanceDay>(dayPath(worksiteId, date));
}

/** Answers with the whole day, the deduced task and the frozen rate included. */
export function recordAttendance(
  worksiteId: string,
  date: string,
  workerId: string,
  payload: IRecordAttendance,
): Promise<IAttendanceDay> {
  return apiFetch<IAttendanceDay>(`${dayPath(worksiteId, date)}/workers/${workerId}`, {
    method: 'PUT',
    data: payload,
  });
}

/** No body: the day is closed as it stands, the untapped recorded absent. */
export function validateAttendanceDay(worksiteId: string, date: string): Promise<IAttendanceDay> {
  return apiFetch<IAttendanceDay>(`${dayPath(worksiteId, date)}/validate`, { method: 'POST' });
}

export function fetchWorker(id: string): Promise<IWorker> {
  return apiFetch<IWorker>(`/workers/${id}`);
}

/** Every rate the worker has had — file, worksites, tasks — latest first. */
export function fetchRateHistory(workerId: string): Promise<IRateChange[]> {
  return apiFetch<IRateChange[]>(`/workers/${workerId}/rate-history`);
}

/** A worker's month on one worksite: the days recorded, and — to those who see pay — what they come to. */
export function fetchWorkerMonth(worksiteId: string, workerId: string, month: string): Promise<IWorkerAttendanceMonth> {
  return apiFetch<IWorkerAttendanceMonth>(
    `/worksites/${encodeURIComponent(worksiteId)}/workers/${encodeURIComponent(workerId)}/attendance?month=${encodeURIComponent(month)}`,
  );
}
