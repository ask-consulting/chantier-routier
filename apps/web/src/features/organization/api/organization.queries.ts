'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Permission, type IOrganization } from '@chantia/shared';
import { useAccessSettled, usePermission } from '@/features/auth';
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
  const settled = useAccessSettled();
  useForgetWhenDenied(STORAGE, allowed);
  // Once the rights are read, never by the role alone; nor beside their reading on a focus back: their answer turns it on again.
  return useQuery({ queryKey: STORAGE, queryFn: fetchStorageUsage, enabled: allowed && settled, staleTime: 0, refetchOnWindowFocus: false });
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
