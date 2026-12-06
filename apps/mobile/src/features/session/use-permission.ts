import { grantAllows, type IAccessGrant, type Permission } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/http-client';
import { useSession } from './session-provider';

export const MY_ACCESS_KEY = ['me', 'access'] as const;

/** What the account may do, and where: its profiles, each on all worksites or on some. */
export async function fetchMyAccess(): Promise<IAccessGrant> {
  return (await apiClient.get<IAccessGrant>('/me/access')).data;
}

/**
 * True when the account holds this capability — on that worksite when one is
 * named. Closed until the API has said: signed out, or the grant not read
 * yet, nothing is allowed. The API checks again on every request; this only
 * decides which buttons are shown.
 */
export function usePermission(permission: Permission, worksiteId?: string): boolean {
  const { user } = useSession();
  const grant = useQuery({
    queryKey: [...MY_ACCESS_KEY, user?.id],
    queryFn: fetchMyAccess,
    enabled: user !== null,
    staleTime: 60_000,
  });
  return user !== null && grant.data !== undefined && grantAllows(grant.data, permission, worksiteId);
}
