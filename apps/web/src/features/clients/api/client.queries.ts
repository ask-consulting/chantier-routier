'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useListPages } from '@/shared/api/list-pages';
import { useSendOnce } from '@/shared/api/send-once';
import { savedNothing } from '@/shared/lib/request-id';
import { clientDisplayName, type ICreateClient, type IUpdateClient } from '@chantia/shared';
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

export function useCreateClient() {
  const queryClient = useQueryClient();
  return useSendOnce({
    mutationFn: createClient,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: clientKeys.all }),
    // It may be there: the list says so before anyone enters it again.
    onError: (error) => {
      if (!savedNothing(error)) {
        void queryClient.invalidateQueries({ queryKey: clientKeys.all });
      }
    },
  });
}

/**
 * A client created to be picked at once: its id. Recorded with its answer
 * lost, it is found again by its name in the list — `null` when the name is
 * there twice, not at all, or the list cannot be read: the person picks it.
 */
export function useCreateClientToPick() {
  const queryClient = useQueryClient();
  return useSendOnce({
    mutationFn: async (data: ICreateClient): Promise<string | null> => {
      const created = await createClient(data);
      if (created) {
        return created.id;
      }
      // Created already: a list that cannot be read is no failure to create.
      const listed = await fetchClients({ paginated: false }).catch(() => null);
      const named = listed?.items.filter((client) => client.displayName === clientDisplayName(data)) ?? [];
      return named.length === 1 ? named[0]!.id : null;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: clientKeys.all }),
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
