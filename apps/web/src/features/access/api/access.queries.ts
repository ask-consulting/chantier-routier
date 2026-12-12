'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSendOnce } from '@/shared/api/send-once';
import type { ICreateUser, ISaveAccessProfile, IUserAccess } from '@chantia/shared';
import {
  createProfile,
  deleteProfile,
  fetchProfile,
  fetchProfiles,
  fetchUserAccesses,
  fetchUsers,
  fetchWorksiteOptions,
  inviteExternal,
  setUserAccesses,
  setUserActive,
  updateProfile,
} from './access.api';

/** The same key the team editor of a worksite reads profiles under: one list, one cache. */
const PROFILES = ['access-profiles'] as const;
const USER_ACCESSES = ['user-accesses'] as const;

export const useProfiles = () => useQuery({ queryKey: PROFILES, queryFn: fetchProfiles });

export const useProfile = (id: string | null) =>
  useQuery({ queryKey: [...PROFILES, id], queryFn: () => fetchProfile(id ?? ''), enabled: id !== null });

const USERS = ['access', 'users'] as const;

export const useUsers = () => useQuery({ queryKey: USERS, queryFn: fetchUsers });

export const useUserAccesses = () => useQuery({ queryKey: USER_ACCESSES, queryFn: fetchUserAccesses });

export const useWorksiteOptions = (enabled: boolean) =>
  useQuery({ queryKey: ['access', 'worksites'], queryFn: fetchWorksiteOptions, enabled });

export function useSaveProfile(id: string | null) {
  const queryClient = useQueryClient();
  return useSendOnce({
    mutationFn: (data: ISaveAccessProfile) => (id ? updateProfile(id, data) : createProfile(data)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PROFILES }),
  });
}

export function useDeleteProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteProfile,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PROFILES }),
  });
}

export function useSetUserAccesses(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (accesses: IUserAccess[]) => setUserAccesses(userId, accesses),
    // Who holds a profile changed too: its count of people.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: USER_ACCESSES }),
        queryClient.invalidateQueries({ queryKey: PROFILES }),
      ]),
  });
}

export function useSetUserActive() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, active }: { userId: string; active: boolean }) => setUserActive(userId, active),
    // A profile counts the people holding it: a deactivated one still holds it.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: USERS }),
  });
}

export function useInviteExternal() {
  const queryClient = useQueryClient();
  return useSendOnce({
    mutationFn: (payload: ICreateUser) => inviteExternal(payload),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: USERS }),
        queryClient.invalidateQueries({ queryKey: USER_ACCESSES }),
        queryClient.invalidateQueries({ queryKey: PROFILES }),
      ]),
  });
}
