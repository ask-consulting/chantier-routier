import { grantAllows, Permission, type IAccessGrant } from '@chantia/shared';
import { CLIENT_CONTACTS_SHELF } from '@/features/client-contacts/storage';
import { SITE_EQUIPMENT_SHELF } from '@/features/site-equipment/storage';
import { forget, keptNames } from '@/shared/offline/device-store';

/**
 * What the phone keeps per worksite under a right, and the right it needs:
 * the one place where a screen kept offline says so. Each shelf is named
 * `<prefix><worksiteId>`.
 */
const KEPT_UNDER_RIGHTS: { prefix: string; allowed: (grant: IAccessGrant, worksiteId: string) => boolean }[] = [
  { prefix: CLIENT_CONTACTS_SHELF, allowed: (grant, id) => grantAllows(grant, Permission.CLIENT_READ) && grantAllows(grant, Permission.WORKSITE_READ, id) },
  { prefix: SITE_EQUIPMENT_SHELF, allowed: (grant, id) => grantAllows(grant, Permission.EQUIPMENT_READ) && grantAllows(grant, Permission.WORKSITE_READ, id) },
];

/**
 * Each time the rights are read from the API — never from the phone's own
 * copy — what they no longer cover goes, without waiting for its screen.
 */
export async function purgeByRights(accountId: string, grant: IAccessGrant): Promise<void> {
  for (const { prefix, allowed } of KEPT_UNDER_RIGHTS) {
    for (const name of await keptNames(accountId, prefix)) {
      if (!allowed(grant, name.slice(prefix.length))) {
        await forget(accountId, name);
      }
    }
  }
}
