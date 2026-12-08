import type { ICompletionEvent, ICreateControlCheck, IControlCheck, IMarkTaskDone, IMyWorksite, IReopenTask, IUpdateTaskProgress, IWorksiteContract, IWorksiteCosts, IWorksiteFigures, IWorksitePlan } from '@chantia/shared';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';
import { apiClient } from '@/shared/api/http-client';
import { uploadWorksitePhoto } from '@/shared/api/upload-photo';

/** By account: what one account read is never shown to the next. */
export const worksiteKeys = {
  list: (accountId: string) => ['worksites', 'list', accountId] as const,
  one: (accountId: string, id: string) => ['worksites', 'one', accountId, id] as const,
  costs: (accountId: string, id: string) => ['worksites', 'costs', accountId, id] as const,
  deadline: (accountId: string, id: string) => ['worksites', 'deadline', accountId, id] as const,
  figures: (accountId: string, id: string) => ['worksites', 'figures', accountId, id] as const,
  plan: (accountId: string, id: string) => ['worksites', 'plan', accountId, id] as const,
  /** By the latest event read too: marked or reopened since, the history is read again. */
  completions: (accountId: string, taskId: string, latest: string | null) => ['worksites', 'completions', accountId, taskId, latest] as const,
};

/** The worksites under way or upcoming the person works on, their figures from the planning. */
export async function fetchWorksites(): Promise<IMyWorksite[]> {
  return (await apiClient.get<IMyWorksite[]>('/my-worksites')).data;
}

export async function fetchWorksite(id: string): Promise<IMyWorksite> {
  return (await apiClient.get<IMyWorksite>(`/my-worksites/${encodeURIComponent(id)}`)).data;
}

/** The market sheet's facts (docs/28), `contract:read`: `null` while the worksite has none. Never its amounts, a route apart. */
export async function fetchWorksiteContract(id: string): Promise<IWorksiteContract | null> {
  return (await apiClient.get<IWorksiteContract | null>(`/worksites/${encodeURIComponent(id)}/contract`)).data;
}

/** Budget against what was spent: asked only with `budget:read` on that worksite. */
export async function fetchWorksiteCosts(id: string): Promise<IWorksiteCosts> {
  return (await apiClient.get<IWorksiteCosts>(`/worksites/${encodeURIComponent(id)}/costs`)).data;
}

/**
 * The worksite's quantities, without any amount (docs/20): `worksite:read`;
 * the plan's block only with `plan:read`, the materials' only with
 * `material:read` — absent otherwise.
 */
export async function fetchWorksiteFigures(id: string): Promise<IWorksiteFigures> {
  return (await apiClient.get<IWorksiteFigures>(`/worksites/${encodeURIComponent(id)}/figures`)).data;
}

/** The worksite's plan — labels, dates, progress; no amount. */
export async function fetchWorksitePlan(id: string): Promise<IWorksitePlan> {
  return (await apiClient.get<IWorksitePlan>(`/worksites/${encodeURIComponent(id)}/plan`)).data;
}

/** A lowest line's progress, 0–100: `progress:record` on the worksite. Online only. */
/** `previousProgress`: the value read — changed meanwhile by someone else, the API answers 409 `progressChanged`, nothing written. */
export async function recordTaskProgress(taskId: string, progress: number, previousProgress: number): Promise<void> {
  const body: IUpdateTaskProgress = { progress, previousProgress };
  await apiClient.patch(`/worksite-tasks/${encodeURIComponent(taskId)}/progress`, body);
}

/** A lowest line marked done (docs/27): taken once per `clientId` — 201, then 200 when sent again. */
export async function markTaskDone(taskId: string, body: IMarkTaskDone, signal?: AbortSignal): Promise<void> {
  await apiClient.post(`/worksite-tasks/${encodeURIComponent(taskId)}/done`, body, { signal });
}

/** A line marked done, reopened with a reason (docs/27): `progress:reopen` on the worksite, online only — never queued. */
export async function reopenTask(taskId: string, body: IReopenTask): Promise<void> {
  await apiClient.post(`/worksite-tasks/${encodeURIComponent(taskId)}/reopen`, body);
}

/** The box's history of a line (docs/27), the most recent first: who marked it, who reopened it and why. */
export async function fetchCompletions(taskId: string): Promise<ICompletionEvent[]> {
  return (await apiClient.get<ICompletionEvent[]>(`/worksite-tasks/${encodeURIComponent(taskId)}/completions`)).data;
}

/** A photo of a check, sent to the worksite before the check that points at it — EXIF and GPS taken off by the API. */
export async function uploadControlPhoto(worksiteId: string, photo: PreparedPhoto, signal?: AbortSignal): Promise<string> {
  return uploadWorksitePhoto(worksiteId, 'control_photo', photo, signal);
}

/** Taken once per `clientId`: sent again after a lost answer, the same check comes back (200). */
export async function recordControlCheck(taskId: string, check: ICreateControlCheck, signal?: AbortSignal): Promise<IControlCheck> {
  return (await apiClient.post<IControlCheck>(`/worksite-tasks/${encodeURIComponent(taskId)}/control-checks`, check, { signal })).data;
}
