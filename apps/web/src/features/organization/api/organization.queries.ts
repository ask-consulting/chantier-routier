'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Permission, type IOrganization } from '@chantia/shared';
import { usePermission } from '@/features/auth';
import { useForgetWhenDenied } from '@/shared/lib/use-forget-when-denied';
import { fetchAssistantHistory, fetchOrganization, fetchStorageUsage, setAssistant, updateOrganization } from './organization.api';

const KEY = ['organization'] as const;

export const useOrganization = () => useQuery({ queryKey: KEY, queryFn: fetchOrganization });

export const useAssistantHistory = () =>
  useQuery({ queryKey: [...KEY, 'assistant-history'], queryFn: fetchAssistantHistory });

const STORAGE = [...KEY, 'storage'] as const;

/** The company's space, for whoever manages the company; never asked otherwise. Read again at each page that shows it: a file sent meanwhile counts. */
export function useStorageUsage() {
  const allowed = usePermission(Permission.ORGANIZATION_MANAGE);
  useForgetWhenDenied(STORAGE, allowed);
  return useQuery({ queryKey: STORAGE, queryFn: fetchStorageUsage, enabled: allowed, staleTime: 0 });
}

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
