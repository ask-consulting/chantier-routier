import { grantAllows, type IAccessGrant, type Permission } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { apiClient, NetworkError } from '@/shared/api/http-client';
import { keep, read } from '@/shared/offline/device-store';
import { useSession } from './session-provider';

export const MY_ACCESS_KEY = ['me', 'access'] as const;

/** What is kept of the grant on the phone: the permissions and where — no name, no profile. */
type KeptGrant = IAccessGrant;
const kept = (grant: IAccessGrant): KeptGrant => ({
  accesses: grant.accesses.map(({ permissions, allWorksites, worksiteIds }) => ({ permissions, allWorksites, worksiteIds }) as IAccessGrant['accesses'][number]),
});

/**
 * What the account may do, and where. Offline, the last grant read — so the
 * roll call can still be taken on a worksite without network; the API checks
 * every write again when it gets it.
 */
export async function fetchMyAccess(accountId: string): Promise<IAccessGrant> {
  try {
    const grant = (await apiClient.get<IAccessGrant>('/me/access')).data;
    await keep(accountId, 'access', kept(grant));
    return grant;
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
 * Whether what the account may do is known yet — read, or failed to be read.
 * Until then, a screen says it is loading, never « not allowed ».
 */
export function useAccessKnown(): boolean {
  const grant = useGrant();
  return grant.data !== undefined || grant.isError;
}

/** The same check, for several worksites at once (a list to choose from). */
export function useAllows(): (permission: Permission, worksiteId?: string) => boolean {
  const { user } = useSession();
  const grant = useGrant();
  return (permission, worksiteId) => user !== null && grant.data !== undefined && grantAllows(grant.data, permission, worksiteId);
}
