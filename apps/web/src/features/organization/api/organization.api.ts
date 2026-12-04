import type { IAssistantConsent, IOrganization, IUpdateOrganization } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

export const fetchOrganization = () => apiFetch<IOrganization>('/organization');

export const updateOrganization = (data: IUpdateOrganization) =>
  apiFetch<IOrganization>('/organization', { method: 'PATCH', data });

export const setAssistant = (enabled: boolean) =>
  apiFetch<IOrganization>('/organization/assistant', { method: 'PUT', data: { enabled } });

export const fetchAssistantHistory = () => apiFetch<IAssistantConsent[]>('/organization/assistant/history');
