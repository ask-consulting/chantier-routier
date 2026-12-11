import { keep, read } from '@/shared/offline/device-store';
import { SHELVES } from '@/shared/offline/kept-under-rights';
import { isPlannedMaterial, isWorksiteId, type PlannedMaterial } from './model';

/** Per account and worksite, seven days at most; gone with `worksite:read` there (`purgeByRights`) and with the account. */
const shelf = (worksiteId: string) => `${SHELVES.siteMaterials}${worksiteId}`;

export async function keepMaterials(accountId: string, worksiteId: string, lines: readonly PlannedMaterial[]): Promise<void> {
  if (isWorksiteId(worksiteId)) {
    await keep(accountId, shelf(worksiteId), lines);
  }
}

export async function readMaterials(accountId: string, worksiteId: string): Promise<{ value: PlannedMaterial[]; savedAt: number } | null> {
  if (!isWorksiteId(worksiteId)) {
    return null;
  }
  const stored = await read<unknown>(accountId, shelf(worksiteId));
  return stored && Array.isArray(stored.value) && stored.value.every(isPlannedMaterial) ? { value: stored.value, savedAt: stored.savedAt } : null;
}
