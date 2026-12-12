import { Permission } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { useAllows } from '@/features/session/use-permission';
import { fromApiOrPhone } from '@/shared/offline/from-api-or-phone';
import { fetchSiteMaterials } from './api';
import { isWorksiteId } from './model';
import { keepMaterials, readMaterials } from './storage';

export const siteMaterialsKey = (accountId: string, worksiteId: string) => ['site-materials', accountId, worksiteId] as const;

/**
 * Where the planned materials are read: `worksite:read` on the worksite, and
 * `material:read`, the company's — as the web's section, and never an outside
 * account's. Otherwise nothing is asked.
 */
export function useAllowsSiteMaterials(): (worksiteId: string) => boolean {
  const allows = useAllows();
  return (worksiteId) => allows(Permission.MATERIAL_READ) && allows(Permission.WORKSITE_READ, worksiteId);
}

export function useSeesSiteMaterials(worksiteId: string | null): boolean {
  const sees = useAllowsSiteMaterials();
  return isWorksiteId(worksiteId) && sees(worksiteId);
}

export function useSiteMaterials(accountId: string, worksiteId: string, allowed: boolean) {
  return useQuery({
    queryKey: siteMaterialsKey(accountId, worksiteId),
    queryFn: () =>
      fromApiOrPhone(
        () => fetchSiteMaterials(worksiteId),
        (lines) => keepMaterials(accountId, worksiteId, lines),
        (lines) => lines,
        () => readMaterials(accountId, worksiteId),
      ),
    enabled: allowed && Boolean(accountId),
    networkMode: 'always',
  });
}
