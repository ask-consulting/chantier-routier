import type { ICreateControlCheck, IControlCheck, IMyWorksite, IStoredFile, IUpdateTaskProgress, IWorksiteCosts, IWorksiteFigures, IWorksitePlan } from '@chantia/shared';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';
import { apiClient } from '@/shared/api/http-client';

/** By account: what one account read is never shown to the next. */
export const worksiteKeys = {
  list: (accountId: string) => ['worksites', 'list', accountId] as const,
  one: (accountId: string, id: string) => ['worksites', 'one', accountId, id] as const,
  costs: (accountId: string, id: string) => ['worksites', 'costs', accountId, id] as const,
  figures: (accountId: string, id: string) => ['worksites', 'figures', accountId, id] as const,
  plan: (accountId: string, id: string) => ['worksites', 'plan', accountId, id] as const,
};

/** The worksites under way or upcoming the person works on, their figures from the planning. */
export async function fetchWorksites(): Promise<IMyWorksite[]> {
  return (await apiClient.get<IMyWorksite[]>('/my-worksites')).data;
}

export async function fetchWorksite(id: string): Promise<IMyWorksite> {
  return (await apiClient.get<IMyWorksite>(`/my-worksites/${encodeURIComponent(id)}`)).data;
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

/** A photo of a check, sent to the worksite before the check that points at it — EXIF and GPS taken off by the API. */
export async function uploadControlPhoto(worksiteId: string, photo: PreparedPhoto): Promise<string> {
  const form = new FormData();
  // The kind first: the API reads it before the file. A literal until the API names it (#274).
  form.append('kind', 'control_photo');
  form.append('file', { uri: photo.uri, name: photo.name, type: 'image/jpeg' } as unknown as Blob);
  return (await apiClient.post<IStoredFile>(`/worksites/${encodeURIComponent(worksiteId)}/files`, form)).data.id;
}

/** Taken once per `clientId`: sent again after a lost answer, the same check comes back (200). */
export async function recordControlCheck(taskId: string, check: ICreateControlCheck): Promise<IControlCheck> {
  return (await apiClient.post<IControlCheck>(`/worksite-tasks/${encodeURIComponent(taskId)}/control-checks`, check)).data;
}
