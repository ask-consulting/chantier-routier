import { grantAllows, Permission, type IAccessGrant } from '@chantia/shared';
import { isUuid } from '@/shared/lib/uuid';
import { forget, keep, keptNames, read } from './device-store';
import { LISTS, SHELVES } from './shelf-names';

export { LISTS, SHELVES } from './shelf-names';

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
  // GET /worksites/:id/expenses/equipment — not served yet: expense:record (docs/30 §12.5).
  expenseMachines: (grant, id) => onWorksite(grant, id, Permission.EXPENSE_RECORD),
  // GET /worksites/:id/purchase-orders — purchase:read.
  deliveryOrders: (grant, id) => onWorksite(grant, id, Permission.PURCHASE_READ),
  // GET /worksites/:id/attendance/:date — timesheet:read.
  attendanceDay: (grant, id) => onWorksite(grant, id, Permission.TIMESHEET_READ),
  // GET /worksites/:id/equipment-day — not served yet: docs/30 §5 asks equipment:log or worksite:read, and the guard worksite:read.
  equipmentDay: (grant, id) => grantAllows(grant, Permission.WORKSITE_READ, id),
  // GET /worksites/:id/task-materials — worksite:read — merged with GET /material-catalog and GET /materials —
  // material:read, the company's: the labels kept may come from either, so both.
  consumptionChoices: (grant, id) => grantAllows(grant, Permission.WORKSITE_READ, id) && grantAllows(grant, Permission.MATERIAL_READ),
  // GET /worksites/:id/journal/:date — journal:read.
  journalDay: (grant, id) => onWorksite(grant, id, Permission.JOURNAL_READ),
  // GET /worksites/:id/plan — worksite:read.
  plan: (grant, id) => grantAllows(grant, Permission.WORKSITE_READ, id),
  // GET /my-worksites/:id — worksite:read.
  worksite: (grant, id) => grantAllows(grant, Permission.WORKSITE_READ, id),
  // From GET /worksites/:id/contract — contract:read.
  deadline: (grant, id) => onWorksite(grant, id, Permission.CONTRACT_READ),
  // GET /worksite-tasks/:id/contract-items — contract:read on the task's worksite (@WorksiteOf).
  taskItems: (grant, id) => onWorksite(grant, id, Permission.CONTRACT_READ),
  // GET /worksites/:id/task-materials — worksite:read, and not an outside account: material:read, which none holds. No price kept.
  siteMaterials: (grant, id) => grantAllows(grant, Permission.WORKSITE_READ, id) && grantAllows(grant, Permission.MATERIAL_READ),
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
      // Task items kept before under the task alone (`<prefix><task>`): never read again, gone whatever the rights — a
      // task's id would pass for a worksite's under an access to every worksite.
      if (shelf === 'taskItems' && !name.slice(prefix.length).includes('.')) {
        await forget(accountId, name);
        continue;
      }
      const worksiteId = name.slice(prefix.length).split('.')[0] ?? '';
      // A worksite's id after the prefix, or not one of these shelves: left as it is — never a queue purged by mistake.
      if (isUuid(worksiteId) && !RULES[shelf](grant, worksiteId)) {
        await forget(accountId, name);
      }
    }
  }
  for (const name of Object.values(LISTS)) {
    const stored = await read<unknown>(accountId, name);
    if (stored && Array.isArray(stored.value)) {
      const left = stored.value.filter((one: unknown) => {
        const id = typeof one === 'object' && one !== null ? (one as { id?: unknown }).id : undefined;
        return typeof id === 'string' && grantAllows(grant, Permission.WORKSITE_READ, id);
      });
      if (left.length !== stored.value.length) {
        // Its age kept: a list cut down is no fresher than it was.
        await keep(accountId, name, left, stored.savedAt);
      }
    }
  }
}
