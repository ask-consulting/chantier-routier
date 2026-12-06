'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchMyDevices, signOutDevice, signOutOtherDevices } from './devices.api';

export const deviceKeys = {
  all: ['my-devices'] as const,
};

export function useMyDevices() {
  return useQuery({ queryKey: deviceKeys.all, queryFn: fetchMyDevices });
}

/** Each write refreshes the list it changed. */
export function useSignOutDevice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: signOutDevice,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: deviceKeys.all }),
  });
}

export function useSignOutOtherDevices() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: signOutOtherDevices,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: deviceKeys.all }),
  });
}
