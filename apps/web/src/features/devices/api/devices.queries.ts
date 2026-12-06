'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchMyDevices, signOutDevice, signOutOtherDevices } from './devices.api';

export const deviceKeys = {
  all: ['my-devices'] as const,
};

export function useMyDevices() {
  return useQuery({ queryKey: deviceKeys.all, queryFn: fetchMyDevices });
}

/**
 * Each write reads the list again — after a failure too: a 404 means the
 * device was already gone (ended from elsewhere), and the list should say so.
 */
export function useSignOutDevice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: signOutDevice,
    onSettled: () => queryClient.invalidateQueries({ queryKey: deviceKeys.all }),
  });
}

export function useSignOutOtherDevices() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: signOutOtherDevices,
    onSettled: () => queryClient.invalidateQueries({ queryKey: deviceKeys.all }),
  });
}
