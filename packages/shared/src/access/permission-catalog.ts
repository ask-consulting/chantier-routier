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
  { key: 'planning', scope: 'worksite', permissions: [Permission.PROGRESS_RECORD, Permission.PROGRESS_REOPEN, Permission.CONSUMPTION_RECORD] },
  // The company's library of reference plans: one for all its worksites.
  { key: 'planLibrary', scope: 'company', permissions: [Permission.PLAN_READ, Permission.PLAN_MANAGE] },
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
  { key: 'journal', scope: 'worksite', permissions: [Permission.JOURNAL_READ, Permission.JOURNAL_WRITE, Permission.JOURNAL_CLOSE] },
  { key: 'purchases', scope: 'worksite', permissions: [Permission.PURCHASE_READ, Permission.PURCHASE_ORDER, Permission.DELIVERY_RECORD] },
  { key: 'contract', scope: 'worksite', permissions: [
      Permission.CONTRACT_READ,
      Permission.CONTRACT_MANAGE,
      Permission.QUANTITY_RECORD,
      Permission.QUANTITY_CORRECT,
    ],
  },
  {
    key: 'measurements',
    scope: 'worksite',
    permissions: [Permission.MEASUREMENT_READ, Permission.MEASUREMENT_MANAGE, Permission.MEASUREMENT_SIGN],
  },
  { key: 'budget', scope: 'worksite', permissions: [Permission.BUDGET_READ, Permission.BUDGET_MANAGE] },
  // Safety (docs/36): by worksite, never a company privilege.
  { key: 'hse', scope: 'worksite', permissions: [Permission.HSE_READ, Permission.HSE_REPORT, Permission.HSE_MANAGE] },
  { key: 'documents', scope: 'worksite', permissions: [Permission.FILE_UPLOAD] },
  // A machine's day on a worksite (docs/30): of the worksite, while the fleet itself is the company's.
  { key: 'equipmentDay', scope: 'worksite', permissions: [Permission.EQUIPMENT_LOG] },
  { key: 'workers', scope: 'company', permissions: [Permission.WORKER_READ, Permission.WORKER_MANAGE] },
  { key: 'payroll', scope: 'company', permissions: [Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE, Permission.PAYROLL_VALIDATE] },
  { key: 'clients', scope: 'company', permissions: [Permission.CLIENT_READ, Permission.CLIENT_MANAGE] },
  { key: 'suppliers', scope: 'company', permissions: [Permission.SUPPLIER_READ, Permission.SUPPLIER_MANAGE] },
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

const ON_A_WORKSITE: ReadonlySet<Permission> = new Set(
  PERMISSION_CATALOG.filter((domain) => domain.scope === 'worksite').flatMap((domain) => domain.permissions),
);

/**
 * Whether an access needs a worksite to mean anything: its profile grants
 * something on a worksite, and it covers none. A profile about the company
 * alone — clients, workers, the fleet — is whole without one.
 */
export function needsWorksite(
  permissions: readonly Permission[],
  access: { allWorksites: boolean; worksiteIds: readonly string[] },
): boolean {
  return !access.allWorksites && access.worksiteIds.length === 0 && permissions.some((p) => ON_A_WORKSITE.has(p));
}

/** 400, field `permissions` of a profile: `hse:manage` without `hse:read` (docs/36 §2.3). */
export const HSE_MANAGE_NEEDS_READ = 'access.errors.manageNeedsRead';

/**
 * Whether a profile manages safety reports it could not read. Refused, never
 * completed in silence: `hse:read` shows the victims' names and the photos,
 * so the administrator ticks it knowingly.
 */
export function managesHseWithoutReading(permissions: readonly Permission[]): boolean {
  return permissions.includes(Permission.HSE_MANAGE) && !permissions.includes(Permission.HSE_READ);
}

/** Keeps known permissions only, once each, in the catalogue's order. */
export function normalizePermissions(permissions: readonly string[]): Permission[] {
  const wanted = new Set(permissions);
  return PERMISSION_CATALOG.flatMap((domain) => domain.permissions).filter((permission) =>
    wanted.has(permission),
  );
}

/**
 * Reads of the company that are privileges all the same: the pay gathers
 * every worksite of a worker — a person who sees two worksites would read a
 * net made of the others (docs/21, Droits). The only read so far.
 */
const COMPANY_WIDE_READS: readonly Permission[] = [Permission.PAYROLL_READ];

/**
 * What, held on the company, changes the company or reads all of it — and so
 * is never given on a list of worksites (a grant asked « may you, anywhere? »
 * would say yes): the company-wide permissions that are not reads — accounts,
 * profiles, the company itself, its workers, clients, suppliers, fleet,
 * materials, the pay (`payroll:manage`) — and `payroll:read`, the pay of every
 * worksite. Given only by an administrator, only on every worksite; a profile
 * on a list carrying one is refused; on a list, dropped from the grant.
 */
export const COMPANY_PRIVILEGES: ReadonlySet<Permission> = new Set([
  ...PERMISSION_CATALOG.filter((domain) => domain.scope === 'company')
    .flatMap((domain) => domain.permissions)
    .filter((permission) => !permission.endsWith(':read')),
  ...COMPANY_WIDE_READS,
]);

export function carriesCompanyPrivilege(permissions: readonly Permission[]): boolean {
  return permissions.some((permission) => COMPANY_PRIVILEGES.has(permission));
}

/**
 * Given only by an administrator, though held on a list of worksites like
 * any: naming who signs for the client. A manager of accounts who could hand
 * `measurement:sign` out could choose the client's signatory.
 */
export const ADMINISTRATOR_GRANTS: ReadonlySet<Permission> = new Set([Permission.MEASUREMENT_SIGN]);

/** What only an administrator may put in a profile, or give: the company's privileges, and the client's signature. */
export function grantedByAdministratorsOnly(permissions: readonly Permission[]): boolean {
  return carriesCompanyPrivilege(permissions) || permissions.some((permission) => ADMINISTRATOR_GRANTS.has(permission));
}
