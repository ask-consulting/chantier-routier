'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useListPages } from '@/shared/api/list-pages';
import { readsAs, useCreation } from '@/shared/api/create-again';
import { clientDisplayName, type IClient, type ICreateClient, type IUpdateClient } from '@chantia/shared';
import {
  createClient,
  deleteClient,
  fetchClient,
  fetchClients,
  updateClient,
  type ClientListParams,
} from './client.api';
import { clientKeys } from './client.keys';

/**
 * The React-facing side of the client endpoints. Every write owns its
 * invalidation, like the other features.
 *
 * An edit also invalidates `['worksites']`: a worksite shows its client's
 * name, and renaming a client must not leave the worksite list quoting the
 * old one until the next reload. The literal rather than `worksiteKeys` —
 * a feature does not reach into another's private files.
 */

const WORKSITES_KEY = ['worksites'] as const;

export function useClients(params?: ClientListParams) {
  return useListPages(clientKeys.list(params), (page) => fetchClients({ ...params, page }));
}

export function useClient(id: string) {
  return useQuery({
    queryKey: clientKeys.detail(id),
    queryFn: () => fetchClient(id),
    enabled: Boolean(id),
  });
}

/** Every client, for a picker. */
export function useClientOptions() {
  return useQuery({ queryKey: clientKeys.list({ paginated: false }), queryFn: () => fetchClients({ paginated: false }) });
}

/** One of this name — and of each phone that was given, whichever contact holds it. */
async function findClient(sent: ICreateClient): Promise<IClient | undefined> {
  const { items } = await fetchClients({ paginated: false });
  const phones = (sent.contacts ?? []).flatMap((contact) => [contact.mobilePhone, contact.landlinePhone]).filter((phone) => phone?.trim());
  return items.find(
    (client) =>
      readsAs(clientDisplayName(sent), client.displayName) &&
      phones.every((phone) => client.contacts.some(({ mobilePhone, landlinePhone }) => readsAs(phone, mobilePhone) || readsAs(phone, landlinePhone))),
  );
}

export function useCreateClient() {
  const queryClient = useQueryClient();
  const readAgain = () => queryClient.invalidateQueries({ queryKey: clientKeys.all });
  return useCreation<ICreateClient, IClient>({ create: createClient, find: findClient, onSuccess: readAgain, readAgain });
}

/**
 * A client created to be picked at once. Recorded with its answer
 * lost, it is found again by its name in the list — `null` when the name is
 * there twice, not at all, or the list cannot be read: the person picks it.
 */
export function useCreateClientToPick() {
  const queryClient = useQueryClient();
  const readAgain = () => queryClient.invalidateQueries({ queryKey: clientKeys.all });
  return useCreation<ICreateClient, IClient>({
    create: async (data, sendId) => {
      const created = await createClient(data, sendId);
      if (created) {
        return created;
      }
      // Created already: a list that cannot be read is no failure to create.
      const listed = await fetchClients({ paginated: false }).catch(() => null);
      const named = listed?.items.filter((client) => client.displayName === clientDisplayName(data)) ?? [];
      return named.length === 1 ? named[0]! : null;
    },
    find: findClient,
    onSuccess: readAgain,
    readAgain,
  });
}

export function useUpdateClient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: IUpdateClient }) => updateClient(id, data),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: clientKeys.all }),
        queryClient.invalidateQueries({ queryKey: WORKSITES_KEY }),
      ]),
  });
}

export function useDeleteClient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteClient,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: clientKeys.all }),
  });
}
