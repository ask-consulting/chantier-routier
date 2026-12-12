import type { IAssistantConsent, IOrganization, IStorageUsage, IUpdateOrganization } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

export const fetchOrganization = () => apiFetch<IOrganization>('/organization');

/** What the company's files take of its space — `organization:manage`, else 403. */
export const fetchStorageUsage = () => apiFetch<IStorageUsage>('/organization/storage');

export const updateOrganization = (data: IUpdateOrganization) =>
  apiFetch<IOrganization>('/organization', { method: 'PATCH', data });

export const setAssistant = (enabled: boolean) =>
  apiFetch<IOrganization>('/organization/assistant', { method: 'PUT', data: { enabled } });

export const fetchAssistantHistory = () => apiFetch<IAssistantConsent[]>('/organization/assistant/history');
