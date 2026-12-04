'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { IOrganization } from '@chantia/shared';
import { fetchAssistantHistory, fetchOrganization, setAssistant, updateOrganization } from './organization.api';

const KEY = ['organization'] as const;

export const useOrganization = () => useQuery({ queryKey: KEY, queryFn: fetchOrganization });

export const useAssistantHistory = () =>
  useQuery({ queryKey: [...KEY, 'assistant-history'], queryFn: fetchAssistantHistory });

function useSaving<T>(save: (value: T) => Promise<IOrganization>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: save,
    onSuccess: (organization) => {
      queryClient.setQueryData(KEY, organization);
      return queryClient.invalidateQueries({ queryKey: [...KEY, 'assistant-history'] });
    },
  });
}

export const useUpdateOrganization = () => useSaving(updateOrganization);
export const useSetAssistant = () => useSaving(setAssistant);
