import { Permission } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { useAllows } from '@/features/session/use-permission';
import { isUuid } from '@/shared/lib/uuid';
import { fromApiOrPhone } from '@/shared/offline/from-api-or-phone';
import { fetchClientContacts } from './api';
import { keepContacts, readContacts } from './storage';

/** `worksite:read` on this worksite — its client — and `client:read`, the company's clients: both, or nothing is asked. */
export function useSeesClientContacts(worksiteId: string | null): boolean {
  const allows = useAllows();
  return isUuid(worksiteId) && allows(Permission.WORKSITE_READ, worksiteId) && allows(Permission.CLIENT_READ);
}

export function useClientContacts(accountId: string, worksiteId: string, allowed: boolean) {
  return useQuery({
    queryKey: ['client-contacts', accountId, worksiteId],
    queryFn: () =>
      fromApiOrPhone(
        () => fetchClientContacts(worksiteId),
        (value) => keepContacts(accountId, worksiteId, value),
        (value) => value,
        () => readContacts(accountId, worksiteId),
      ),
    enabled: allowed && Boolean(accountId),
    networkMode: 'always',
  });
}
