'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  grantAllows,
  grantedPermissions,
  profileNames,
  permissionsForRole,
  type IAccessGrant,
  type Permission,
} from '@chantia/shared';
import { fetchMyAccess } from '../api/auth.api';
import { useSession } from './session-provider';

/**
 * What the signed-in account may do, and where.
 *
 * The answer comes from the account's accesses — profiles on scopes of
 * worksites, set by the administrator — read from `/me/access`, the same ones
 * the API guards with. Until they arrive, the base profile of the account's
 * role answers: the same permissions an account had before profiles, so a
 * first paint does not flash buttons in and out.
 *
 * **This is not a security boundary.** Anything hidden here is still reachable by
 * hand; the API refuses it. What this buys is an interface that does not offer
 * buttons that will answer 403.
 */
export const MY_ACCESS_KEY = ['me', 'access'] as const;

export function useAccessGrant(): IAccessGrant | null {
  const { user } = useSession();
  const query = useQuery({
    queryKey: [...MY_ACCESS_KEY, user?.id],
    queryFn: fetchMyAccess,
    enabled: user !== null,
    staleTime: 60_000,
  });
  return user ? (query.data ?? null) : null;
}

export function usePermissions(): readonly Permission[] {
  const { user } = useSession();
  const grant = useAccessGrant();
  return useMemo(() => {
    if (!user) {
      return [];
    }
    return grant ? grantedPermissions(grant) : permissionsForRole(user.role);
  }, [user, grant]);
}

/**
 * True when the account holds this capability — on that worksite when one is
 * named, anywhere otherwise. False while signed out.
 */
export function usePermission(permission: Permission, worksiteId?: string): boolean {
  const held = usePermissions();
  const grant = useAccessGrant();
  if (worksiteId !== undefined && grant) {
    return grantAllows(grant, permission, worksiteId);
  }
  return held.includes(permission);
}

/**
 * Who the account is, in a few words: the profiles it holds — « Chef de projet
 * · Secrétaire » — or, until they are read, the label of its role.
 */
export function useAccountTitle(roleLabel: string): string {
  const grant = useAccessGrant();
  const names = grant ? profileNames(grant) : [];
  return names.length > 0 ? names.join(' · ') : roleLabel;
}

export function useEveryPermission(permissions: readonly Permission[]): boolean {
  const held = usePermissions();
  return permissions.every((permission) => held.includes(permission));
}
