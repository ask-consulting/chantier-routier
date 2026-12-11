import { keep, read } from '@/shared/offline/device-store';
import { isSiteMachine, type SiteMachine } from './model';

/** Per account and worksite, seven days at most, gone with the account (`forgetAccount`). */
const shelf = (worksiteId: string) => `site-equipment.${worksiteId}`;

export const keepMachines = (accountId: string, worksiteId: string, machines: readonly SiteMachine[]) => keep(accountId, shelf(worksiteId), machines);

/** As this app wrote it, or nothing: one row out of shape, and the whole list is not shown. */
export async function readMachines(accountId: string, worksiteId: string): Promise<{ value: SiteMachine[]; savedAt: number } | null> {
  const stored = await read<unknown>(accountId, shelf(worksiteId));
  return stored && Array.isArray(stored.value) && stored.value.every(isSiteMachine) ? { value: stored.value, savedAt: stored.savedAt } : null;
}
