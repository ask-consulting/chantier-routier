import { grantAllows, Permission, type IAccessGrant } from '@chantia/shared';
import { forget, keptNames } from './device-store';

/**
 * Every shelf the phone keeps for one worksite under a right — its name,
 * `<prefix><worksiteId>` or `<prefix><worksiteId>.<more>`. A screen takes its
 * prefix from here: the rule and the name stay together, and nothing here
 * reads a feature. A new shelf kept under a right is added here, or it is
 * never purged.
 */
export const SHELVES = {
  clientContacts: 'client-contacts.',
  siteEquipment: 'site-equipment.',
  contractFacts: 'contract.facts.',
  expenseWorkers: 'expenses.workers.',
  deliveryOrders: 'deliveries.orders.',
  attendanceDay: 'attendance.day.',
} as const;

type Shelf = keyof typeof SHELVES;

/**
 * What each one needs, as the API asks it — checked in its controllers, never
 * assumed: a route under `worksites/:worksiteId` asks its permissions *on that
 * worksite*, and `worksite:read` there as well (`PermissionsGuard`).
 */
const RULES: Record<Shelf, (grant: IAccessGrant, worksiteId: string) => boolean> = {
  // GET /clients/:id — client:read, the company's; its worksite read through GET /worksites/:id.
  clientContacts: (grant, id) => grantAllows(grant, Permission.CLIENT_READ) && grantAllows(grant, Permission.WORKSITE_READ, id),
  // GET /equipment-assignments — equipment:read, the company's fleet.
  siteEquipment: (grant, id) => grantAllows(grant, Permission.EQUIPMENT_READ) && grantAllows(grant, Permission.WORKSITE_READ, id),
  // GET /worksites/:id/contract — contract:read. The facts kept carry no amount (`MarketFacts`).
  contractFacts: (grant, id) => onWorksite(grant, id, Permission.CONTRACT_READ),
  // GET /worksites/:id/expenses/workers — expense:record.
  expenseWorkers: (grant, id) => onWorksite(grant, id, Permission.EXPENSE_RECORD),
  // GET /worksites/:id/purchase-orders — purchase:read.
  deliveryOrders: (grant, id) => onWorksite(grant, id, Permission.PURCHASE_READ),
  // GET /worksites/:id/attendance/:date — timesheet:read.
  attendanceDay: (grant, id) => onWorksite(grant, id, Permission.TIMESHEET_READ),
};

const onWorksite = (grant: IAccessGrant, worksiteId: string, permission: Permission) =>
  grantAllows(grant, permission, worksiteId) && grantAllows(grant, Permission.WORKSITE_READ, worksiteId);

/**
 * Each time the rights are read from the API — never from the phone's own
 * copy — what they no longer cover goes, without waiting for its screen.
 */
export async function purgeByRights(accountId: string, grant: IAccessGrant): Promise<void> {
  for (const shelf of Object.keys(SHELVES) as Shelf[]) {
    const prefix = SHELVES[shelf];
    for (const name of await keptNames(accountId, prefix)) {
      const worksiteId = name.slice(prefix.length).split('.')[0] ?? '';
      if (!RULES[shelf](grant, worksiteId)) {
        await forget(accountId, name);
      }
    }
  }
}
