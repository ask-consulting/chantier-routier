import { keep, read } from '@/shared/offline/device-store';
import { SHELVES } from '@/shared/offline/kept-under-rights';
import { isUuid } from '@/shared/lib/uuid';
import { isClientContacts, type ClientContacts } from './model';

/** Per account and worksite, seven days at most, gone with the account (`forgetAccount`). */
const shelf = (worksiteId: string) => `${SHELVES.clientContacts}${worksiteId}`;

export async function keepContacts(accountId: string, worksiteId: string, value: ClientContacts): Promise<void> {
  if (isUuid(worksiteId)) {
    // Already reduced by `clientContacts` the moment it came: the one list of what is kept.
    await keep(accountId, shelf(worksiteId), value);
  }
}

export async function readContacts(accountId: string, worksiteId: string): Promise<{ value: ClientContacts; savedAt: number } | null> {
  if (!isUuid(worksiteId)) {
    return null;
  }
  const stored = await read<unknown>(accountId, shelf(worksiteId));
  return stored && isClientContacts(stored.value) ? { value: stored.value, savedAt: stored.savedAt } : null;
}
