import type { IClient, IWorksite } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { clientContacts, type ClientContacts } from './model';

/**
 * The worksite's client (`worksite:read`), then its contacts (`client:read`),
 * reduced the moment they arrive: no other field goes further than this function.
 */
export async function fetchClientContacts(worksiteId: string): Promise<ClientContacts> {
  const worksite = (await apiClient.get<IWorksite>(`/worksites/${worksiteId}`)).data;
  if (worksite.client === null) {
    return clientContacts(null);
  }
  return clientContacts((await apiClient.get<IClient>(`/clients/${worksite.client.id}`)).data);
}
