import { keep, read } from '@/shared/offline/device-store';
import { SHELVES } from '@/shared/offline/kept-under-rights';
import { isSiteMachine, isWorksiteId, type SiteMachines } from './model';

/** Per account and worksite, seven days at most, gone with the account (`forgetAccount`). */
const shelf = (worksiteId: string) => `${SHELVES.siteEquipment}${worksiteId}`;

export async function keepMachines(accountId: string, worksiteId: string, read: SiteMachines): Promise<void> {
  if (isWorksiteId(worksiteId)) {
    await keep(accountId, shelf(worksiteId), { machines: read.machines, cut: read.cut });
  }
}

/** As this app wrote it, or nothing: one row out of shape, and the whole list is not shown. */
export async function readMachines(accountId: string, worksiteId: string): Promise<{ value: SiteMachines; savedAt: number } | null> {
  if (!isWorksiteId(worksiteId)) {
    return null;
  }
  const stored = await read<unknown>(accountId, shelf(worksiteId));
  const value = stored?.value as Partial<SiteMachines> | undefined;
  return stored && value && Array.isArray(value.machines) && value.machines.every(isSiteMachine) && typeof value.cut === 'boolean'
    ? { value: { machines: value.machines, cut: value.cut }, savedAt: stored.savedAt }
    : null;
}
