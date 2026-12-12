'use client';

import { useCallback, useMemo } from 'react';
import { useIsFetching, useQuery } from '@tanstack/react-query';
import {
  grantAllows,
  grantedPermissions,
  Permission,
  profileNames,
  permissionsForRole,
  worksitesAllowed,
  type IAccessGrant,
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

/**
 * True once the account's rights are read and not being read again — a focus
 * back on the window reads `/me/access` anew. A request only a right allows
 * (the market's amounts under budget:read) waits for this, rather than leaving
 * with a right that may just have been taken away and coming back with a 403.
 */
export function useAccessSettled(): boolean {
  const { user } = useSession();
  const grant = useAccessGrant();
  const reading = useIsFetching({ queryKey: MY_ACCESS_KEY }) > 0;
  return user !== null && grant !== null && !reading;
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
 * The same answer as `usePermission`, for many worksites at once — a list
 * where each row is its own worksite: hooks are not called in a loop.
 */
export function useAllows(): (permission: Permission, worksiteId?: string) => boolean {
  const held = usePermissions();
  const grant = useAccessGrant();
  return useCallback(
    (permission: Permission, worksiteId?: string) => (worksiteId !== undefined && grant ? grantAllows(grant, permission, worksiteId) : held.includes(permission)),
    [grant, held],
  );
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

export function useEveryPermission(permissions: readonly Permission[], worksiteId?: string): boolean {
  const held = usePermissions();
  const grant = useAccessGrant();
  // On a worksite: held there — a right on another worksite is not this one's.
  if (worksiteId !== undefined) {
    return grant !== null && permissions.every((permission) => grantAllows(grant, permission, worksiteId));
  }
  return permissions.every((permission) => held.includes(permission));
}

/**
 * The permission on every worksite — present and future — not on a list. What
 * the API asks to create a worksite, for one.
 */
export function usePermissionEverywhere(permission: Permission): boolean {
  const grant = useAccessGrant();
  return grant !== null && worksitesAllowed(grant, permission) === 'all';
}

/**
 * Whether the account holds every permission there is — the administrator's
 * profile. A hint for the screen only, to offer what it may give: the API
 * decides, on the profile itself.
 */
export function useIsAdministrator(): boolean {
  const held = usePermissions();
  return Object.values(Permission).every((permission) => held.includes(permission));
}
