import type { IClient, IWorksite } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { isUuid } from '@/shared/lib/uuid';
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
  const clientId = worksite.client.id;
  if (!isUuid(clientId)) {
    throw new Error('A client id that is not one');
  }
  return clientContacts((await apiClient.get<IClient>(`/clients/${encodeURIComponent(clientId)}`)).data);
}
