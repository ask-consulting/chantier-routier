import type {
  IAddWorksiteTask,
  ICreateTaskLink,
  IInitializeWorksitePlan,
  IOrganizationPlanSummary,
  IPlanProposal,
  IPlanProposalInput,
  IPlanTemplateSummary,
  IUpdateWorksiteTask,
  IWorksitePlan,
  IWorksiteTask,
} from '@chantia/shared';
import { apiFetch, createOnce } from '@/shared/api/http-client';

export function fetchWorksitePlan(worksiteId: string): Promise<IWorksitePlan> {
  return apiFetch<IWorksitePlan>(`/worksites/${worksiteId}/plan`);
}

export function initializeWorksitePlan(
  worksiteId: string,
  payload: IInitializeWorksitePlan,
): Promise<IWorksitePlan> {
  return apiFetch<IWorksitePlan>(`/worksites/${worksiteId}/plan`, {
    method: 'POST',
    data: payload,
  });
}

export function deleteWorksitePlan(worksiteId: string): Promise<void> {
  return apiFetch<void>(`/worksites/${worksiteId}/plan`, { method: 'DELETE' });
}

/** A line added by hand (docs/22): a phase without `parentId`; 201 with the line, `null` recorded with its answer lost. */
export function addWorksiteTask(worksiteId: string, payload: IAddWorksiteTask, sendId?: string): Promise<IWorksiteTask | null> {
  return createOnce<IWorksiteTask>(`/worksites/${worksiteId}/plan/tasks`, payload, sendId);
}

/** A line and everything under it (docs/22); refused while one of them holds a fact recorded. */
export function deleteWorksiteTask(id: string): Promise<void> {
  return apiFetch<void>(`/worksite-tasks/${id}`, { method: 'DELETE' });
}

export function updateWorksiteTask(id: string, payload: IUpdateWorksiteTask): Promise<void> {
  return apiFetch<void>(`/worksite-tasks/${id}`, { method: 'PATCH', data: payload });
}

/** The planning proposed from the schedule (docs/28): computed, nothing written. */
export function fetchPlanProposal(worksiteId: string): Promise<IPlanProposal> {
  return apiFetch<IPlanProposal>(`/worksites/${worksiteId}/plan/proposal`);
}

/** The proposal as the person left it, created in one go: 201, the planning. */
export function createPlanFromProposal(worksiteId: string, input: IPlanProposalInput): Promise<IWorksitePlan> {
  return apiFetch<IWorksitePlan>(`/worksites/${worksiteId}/plan/from-proposal`, { method: 'POST', data: input });
}

export function fetchPlanTemplates(): Promise<IPlanTemplateSummary[]> {
  return apiFetch<IPlanTemplateSummary[]>('/plan-templates');
}

export function fetchOrganizationPlans(): Promise<IOrganizationPlanSummary[]> {
  return apiFetch<IOrganizationPlanSummary[]>('/organization-plans');
}

/** « B after A » (docs/33, `worksite:manage`): 201 `{ id }`. */
export function createTaskLink(worksiteId: string, payload: ICreateTaskLink): Promise<{ id: string }> {
  return apiFetch<{ id: string }>(`/worksites/${worksiteId}/plan/links`, { method: 'POST', data: payload });
}

/** A link taken off: 204. */
export function deleteTaskLink(id: string): Promise<void> {
  return apiFetch<void>(`/task-links/${id}`, { method: 'DELETE' });
}
