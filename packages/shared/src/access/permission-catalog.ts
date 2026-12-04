import { Permission } from '../enums/permission.enums';

/**
 * Every permission, grouped as the profile editor shows them.
 *
 * **On a worksite**: what an access grants only on the worksites it covers.
 * **On the company**: what is about no worksite — workers, clients, the fleet,
 * the catalogue, accounts — and holds wherever the access is.
 *
 * Within a domain the order runs from reading to deciding: ticking a later one
 * without the first makes little sense, and the editor can say so.
 */
export type PermissionScope = 'worksite' | 'company';

export interface IPermissionDomain {
  key: string;
  scope: PermissionScope;
  permissions: readonly Permission[];
}

export const PERMISSION_CATALOG: readonly IPermissionDomain[] = [
  { key: 'worksite', scope: 'worksite', permissions: [Permission.WORKSITE_READ, Permission.WORKSITE_MANAGE] },
  {
    key: 'planning',
    scope: 'worksite',
    permissions: [Permission.PLAN_READ, Permission.PLAN_MANAGE, Permission.PROGRESS_RECORD],
  },
  {
    key: 'attendance',
    scope: 'worksite',
    permissions: [
      Permission.TIMESHEET_READ,
      Permission.TIMESHEET_RECORD,
      Permission.TIMESHEET_MANAGE,
      Permission.TIMESHEET_CORRECT,
    ],
  },
  {
    key: 'expenses',
    scope: 'worksite',
    permissions: [Permission.EXPENSE_READ, Permission.EXPENSE_RECORD, Permission.EXPENSE_MANAGE],
  },
  { key: 'budget', scope: 'worksite', permissions: [Permission.BUDGET_READ, Permission.BUDGET_MANAGE] },
  { key: 'documents', scope: 'worksite', permissions: [Permission.FILE_UPLOAD] },
  { key: 'workers', scope: 'company', permissions: [Permission.WORKER_READ, Permission.WORKER_MANAGE] },
  { key: 'clients', scope: 'company', permissions: [Permission.CLIENT_READ, Permission.CLIENT_MANAGE] },
  {
    key: 'equipment',
    scope: 'company',
    permissions: [
      Permission.EQUIPMENT_READ,
      Permission.EQUIPMENT_MANAGE,
      Permission.EQUIPMENT_CORRECT_HISTORY,
    ],
  },
  { key: 'materials', scope: 'company', permissions: [Permission.MATERIAL_READ, Permission.MATERIAL_MANAGE] },
  {
    key: 'accounts',
    scope: 'company',
    permissions: [
      Permission.ORGANIZATION_READ,
      Permission.ORGANIZATION_MANAGE,
      Permission.USER_READ,
      Permission.USER_MANAGE,
    ],
  },
];

/** Keeps known permissions only, once each, in the catalogue's order. */
export function normalizePermissions(permissions: readonly string[]): Permission[] {
  const wanted = new Set(permissions);
  return PERMISSION_CATALOG.flatMap((domain) => domain.permissions).filter((permission) =>
    wanted.has(permission),
  );
}
