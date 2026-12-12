import type {
  ITaskOwnMeasure,
  IUpdateTaskOwnMeasure,
  ITaskContractItem,
  IAccessProfile,
  ICompletionEvent,
  IMarkTaskDone,
  IReopenTask,
  IUpdateTaskProgress,
  IUpdateWorksiteMembers,
  IAssignTaskWorker,
  IAttachWorksiteWorker,
  IEquipmentAssignment,
  ITaskTeam,
  ITaskWorker,
  IWorker,
  IMyWorksite,
  IUser,
  IWorksiteMember,
  IWorksitePlan,
  IWorksiteWorker,
} from '@chantia/shared';
import { apiFetch, type Paginated } from '@/shared/api/http-client';
import { readEveryPage } from '@/shared/api/read-every-page';

export function fetchMyWorksites(): Promise<IMyWorksite[]> {
  return apiFetch<IMyWorksite[]>('/my-worksites');
}

export function fetchMyWorksite(id: string): Promise<IMyWorksite> {
  return apiFetch<IMyWorksite>(`/my-worksites/${id}`);
}

export function fetchPlan(worksiteId: string): Promise<IWorksitePlan> {
  return apiFetch<IWorksitePlan>(`/worksites/${worksiteId}/plan`);
}

/** With the progress read before the change: changed since by someone else, the API refuses it (409 `progressChanged`). */
export function updateTaskProgress(taskId: string, update: IUpdateTaskProgress): Promise<void> {
  return apiFetch<void>(`/worksite-tasks/${taskId}/progress`, {
    method: 'PATCH',
    data: update,
  });
}

/** A lowest line marked done (docs/27): once per `clientId`, against the latest event read (`basedOn`). */
export function markTaskDone(taskId: string, body: IMarkTaskDone): Promise<void> {
  return apiFetch<void>(`/worksite-tasks/${encodeURIComponent(taskId)}/done`, { method: 'POST', data: body });
}

/** A line marked done, opened again with a reason: online only, under `progress:reopen`. */
export function reopenTask(taskId: string, body: IReopenTask): Promise<void> {
  return apiFetch<void>(`/worksite-tasks/${encodeURIComponent(taskId)}/reopen`, { method: 'POST', data: body });
}

/** A task's own quantity (docs/27), for a line with no item of the schedule: under `worksite:manage`. */
export function giveOwnMeasure(taskId: string, body: ITaskOwnMeasure): Promise<ITaskContractItem> {
  return apiFetch<ITaskContractItem>(`/worksite-tasks/${encodeURIComponent(taskId)}/measure`, { method: 'POST', data: body });
}

/** Its unit — until a quantity is recorded — or what is planned: only what changed is sent. */
export function changeOwnMeasure(taskId: string, body: IUpdateTaskOwnMeasure): Promise<ITaskContractItem> {
  return apiFetch<ITaskContractItem>(`/worksite-tasks/${encodeURIComponent(taskId)}/measure`, { method: 'PATCH', data: body });
}

/** Each time the box was marked or reopened, the most recent first. */
export function fetchCompletions(taskId: string): Promise<ICompletionEvent[]> {
  return apiFetch<ICompletionEvent[]>(`/worksite-tasks/${encodeURIComponent(taskId)}/completions`);
}

export function fetchMembers(worksiteId: string): Promise<IWorksiteMember[]> {
  return apiFetch<IWorksiteMember[]>(`/worksites/${worksiteId}/members`);
}

export function setMembers(worksiteId: string, members: IUpdateWorksiteMembers['members']): Promise<void> {
  return apiFetch<void>(`/worksites/${worksiteId}/members`, { method: 'PUT', data: { members } });
}

/** The company's profiles: what a member of a worksite's team may do there. */
export function fetchProfiles(): Promise<IAccessProfile[]> {
  return apiFetch<IAccessProfile[]>('/access-profiles');
}

/** The organization's active accounts: who can be put on a worksite. */
export async function fetchAccounts(): Promise<IUser[]> {
  const page = await apiFetch<Paginated<IUser>>('/users?paginated=false&active=true');
  return page.items;
}

export async function fetchAssignments(worksiteId: string): Promise<IEquipmentAssignment[]> {
  // Oldest first: cut short, the stays left out would be the ones to pick.
  const every = await readEveryPage((page, limit) =>
    apiFetch<Paginated<IEquipmentAssignment>>(`/equipment-assignments?worksiteId=${worksiteId}&page=${page}&limit=${limit}`),
  );
  return every.items;
}

export function fetchTaskTeam(worksiteId: string): Promise<ITaskTeam> {
  return apiFetch<ITaskTeam>(`/worksites/${worksiteId}/task-team`);
}

export function assignTaskWorker(taskId: string, payload: IAssignTaskWorker): Promise<ITaskWorker> {
  return apiFetch<ITaskWorker>(`/worksite-tasks/${taskId}/workers`, {
    method: 'POST',
    data: payload,
  });
}

export function removeTaskWorker(id: string): Promise<void> {
  return apiFetch<void>(`/task-workers/${id}`, { method: 'DELETE' });
}

/** On the worksite itself, on no task: the guard, the driver — by the day or the hour. */
export function attachWorksiteWorker(worksiteId: string, payload: IAttachWorksiteWorker): Promise<IWorksiteWorker> {
  return apiFetch<IWorksiteWorker>(`/worksites/${worksiteId}/workers`, { method: 'POST', data: payload });
}

export function detachWorksiteWorker(id: string): Promise<void> {
  return apiFetch<void>(`/worksite-workers/${id}`, { method: 'DELETE' });
}

export function linkTaskEquipment(taskId: string, equipmentAssignmentId: string): Promise<void> {
  return apiFetch<void>(`/worksite-tasks/${taskId}/equipment`, {
    method: 'POST',
    data: { equipmentAssignmentId },
  });
}

export function unlinkTaskEquipment(id: string): Promise<void> {
  return apiFetch<void>(`/task-equipment/${id}`, { method: 'DELETE' });
}

/** The workers still on the payroll: who can be put on a task. */
export async function fetchActiveWorkers(): Promise<IWorker[]> {
  const page = await apiFetch<Paginated<IWorker>>('/workers?paginated=false&active=true');
  return page.items;
}
