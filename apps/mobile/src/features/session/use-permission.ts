import { grantAllows, type IAccessGrant, type Permission } from '@chantia/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { apiClient, NetworkError } from '@/shared/api/http-client';
import { heldAccount, keep, read } from '@/shared/offline/device-store';
import { purgeByRights } from '@/shared/offline/kept-under-rights';
import { useSession } from './session-provider';

export const MY_ACCESS_KEY = ['me', 'access'] as const;

/** What is kept of the grant on the phone: the permissions and where — no name, no profile. */
type KeptGrant = IAccessGrant;
const kept = (grant: IAccessGrant): KeptGrant => ({
  accesses: grant.accesses.map(({ permissions, allWorksites, worksiteIds }) => ({ permissions, allWorksites, worksiteIds }) as IAccessGrant['accesses'][number]),
});

/** The rights as the API has them now — never the phone's own copy. */
async function readMyAccess(accountId: string): Promise<IAccessGrant> {
  const grant = (await apiClient.get<IAccessGrant>('/me/access')).data;
  // Another account by the time it answers: nothing kept, nothing purged under this one's name.
  if (heldAccount() !== accountId) {
    return grant;
  }
  await keep(accountId, 'access', kept(grant));
  await purgeByRights(accountId, grant);
  return grant;
}

/**
 * What the account may do, and where. Offline, the last grant read — so the
 * roll call can still be taken on a worksite without network; the API checks
 * every write again when it gets it.
 */
export async function fetchMyAccess(accountId: string): Promise<IAccessGrant> {
  try {
    return await readMyAccess(accountId);
  } catch (error) {
    const stored = error instanceof NetworkError ? await read<KeptGrant>(accountId, 'access') : null;
    if (stored) {
      return stored.value;
    }
    throw error;
  }
}

/**
 * True when the account holds this capability — on that worksite when one is
 * named. Closed until a grant is known: signed out, or never read, nothing is
 * allowed. The API checks again on every request; this only decides which
 * buttons are shown.
 */
export function usePermission(permission: Permission, worksiteId?: string): boolean {
  return useAllows()(permission, worksiteId);
}

function useGrant() {
  const { user } = useSession();
  return useQuery({
    queryKey: [...MY_ACCESS_KEY, user?.id],
    queryFn: () => fetchMyAccess(user!.id),
    enabled: user !== null,
    staleTime: 60_000,
    networkMode: 'always',
  });
}

/**
 * Whether what the account may do is known yet. While it is read, a screen
 * says it is loading; when it could not be read (no network and none kept, a
 * server error), that it could not be read, with a way to try again — never
 * « not allowed » in either case.
 */
export function useAccessKnown(): { state: 'reading' | 'known' | 'failed'; retry: () => void } {
  const grant = useGrant();
  const { refetch } = grant;
  const retry = useCallback(() => void refetch(), [refetch]);
  return { state: grant.data !== undefined ? 'known' : grant.isError ? 'failed' : 'reading', retry };
}

/**
 * True once the account's rights are known and not being read again — back in
 * the foreground, `/me/access` is read anew. A request only a right allows (the
 * amounts under budget:read) waits for this, rather than leaving alongside a
 * reading that may take the right away and coming back with a 403 (the web's
 * `useAccessSettled`, #713).
 */
export function useAccessSettled(): boolean {
  const { user } = useSession();
  const grant = useGrant();
  return user !== null && grant.data !== undefined && !grant.isFetching;
}

/**
 * The same check on rights read again from the API, for a gesture nothing
 * checks after it — a text handed to another app. It fails when they cannot be
 * read, and is « no » when the account is no longer the one who asked. What is
 * read takes the place of what the screens knew.
 */
export function useAllowedNow(): (permissions: readonly Permission[], worksiteId: string) => Promise<boolean> {
  const { user } = useSession();
  const queryClient = useQueryClient();
  const accountId = user?.id ?? null;
  return useCallback(
    async (permissions, worksiteId) => {
      if (accountId === null) {
        return false;
      }
      const grant = await readMyAccess(accountId);
      if (heldAccount() !== accountId) {
        return false;
      }
      queryClient.setQueryData([...MY_ACCESS_KEY, accountId], grant);
      return permissions.every((permission) => grantAllows(grant, permission, worksiteId));
    },
    [accountId, queryClient],
  );
}

/** The same check, for several worksites at once (a list to choose from). */
export function useAllows(): (permission: Permission, worksiteId?: string) => boolean {
  const { user } = useSession();
  const grant = useGrant();
  return (permission, worksiteId) => user !== null && grant.data !== undefined && grantAllows(grant.data, permission, worksiteId);
}
