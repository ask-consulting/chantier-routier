import type { IClient } from '@chantia/shared';
import { clientContacts, type ClientContacts } from '@/features/client-contacts/model';
import { apiClient } from '@/shared/api/http-client';
import { isUuid } from '@/shared/lib/uuid';
import { clientRow, clientsQuery, type ClientsPage } from './model';

interface ClientsAnswer {
  items: IClient[];
  total: number;
  page: number;
  limit: number;
}

/** Under `client:read`: a page of the company's clients, by name — reduced as it arrives. */
export async function fetchClients(search: string, page: number, signal?: AbortSignal): Promise<ClientsPage> {
  const { data } = await apiClient.get<ClientsAnswer>(`/clients?${clientsQuery(search, page)}`, { signal });
  return { rows: data.items.map(clientRow), page: data.page, more: data.page * data.limit < data.total };
}

/** One client's contacts, under `client:read` — the name and whom to call, never the billing address. */
export async function fetchClient(clientId: string, signal?: AbortSignal): Promise<ClientContacts> {
  if (!isUuid(clientId)) {
    throw new Error('A client id that is not one');
  }
  return clientContacts((await apiClient.get<IClient>(`/clients/${encodeURIComponent(clientId)}`, { signal })).data);
}
