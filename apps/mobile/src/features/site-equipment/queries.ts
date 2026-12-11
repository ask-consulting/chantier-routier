import { Permission } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { useAllows } from '@/features/session/use-permission';
import { isWorksiteId } from './model';
import { fromApiOrPhone } from '@/shared/offline/from-api-or-phone';
import { fetchSiteMachines } from './api';
import { keepMachines, readMachines } from './storage';

/** `equipment:read` — the company's fleet — and `worksite:read` on this worksite: both, or nothing is asked. */
export function useSeesSiteMachines(worksiteId: string | null): boolean {
  const allows = useAllows();
  return isWorksiteId(worksiteId) && allows(Permission.EQUIPMENT_READ) && allows(Permission.WORKSITE_READ, worksiteId);
}

export function useSiteMachines(accountId: string, worksiteId: string, allowed: boolean) {
  return useQuery({
    queryKey: ['site-equipment', accountId, worksiteId],
    queryFn: () =>
      fromApiOrPhone(
        () => fetchSiteMachines(worksiteId),
        (machines) => keepMachines(accountId, worksiteId, machines),
        (machines) => machines,
        () => readMachines(accountId, worksiteId),
      ),
    enabled: allowed && Boolean(accountId),
    networkMode: 'always',
  });
}
