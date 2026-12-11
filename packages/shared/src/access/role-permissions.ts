import { Permission } from '../enums/permission.enums';
import { UserRole } from '../enums/user.enums';

/**
 * The single authorization table of the product.
 *
 * Roles are static (there is no per-tenant role editor), so the mapping is a
 * constant rather than a database table: authorization needs no query, and the
 * access token alone is enough to decide. Web and mobile import the very same
 * table to hide actions the caller cannot perform, which keeps the UI and the
 * API from drifting apart.
 */
export const ROLE_PERMISSIONS: Readonly<Record<UserRole, readonly Permission[]>> = {
  /** Owner of the tenant: everything, including account management. */
  [UserRole.ADMIN]: Object.values(Permission),

  /**
   * Conducteur de travaux — runs the worksites and their money, but does not
   * hand out accounts.
   */
  [UserRole.SITE_MANAGER]: [
    Permission.ORGANIZATION_READ,
    Permission.USER_READ,
    Permission.WORKSITE_READ,
    Permission.WORKSITE_MANAGE,
    Permission.CLIENT_READ,
    Permission.CLIENT_MANAGE,
    Permission.SUPPLIER_READ,
    Permission.SUPPLIER_MANAGE,
    Permission.PURCHASE_READ,
    Permission.PURCHASE_ORDER,
    Permission.DELIVERY_RECORD,
    Permission.CONTRACT_READ,
    Permission.CONTRACT_MANAGE,
    Permission.QUANTITY_RECORD,
    // What each task used of the materials, day by day (docs/25).
    Permission.CONSUMPTION_RECORD,
    // A machine's day on the worksite: hour meter, hours, diesel — never a price (docs/30).
    Permission.EQUIPMENT_LOG,
    Permission.QUANTITY_CORRECT,
    // Draws the statements up; signing them is the client's side.
    Permission.MEASUREMENT_READ,
    Permission.MEASUREMENT_MANAGE,
    Permission.EQUIPMENT_READ,
    Permission.EQUIPMENT_MANAGE,
    Permission.MATERIAL_READ,
    Permission.MATERIAL_MANAGE,
    Permission.PLAN_READ,
    Permission.PLAN_MANAGE,
    Permission.PROGRESS_RECORD,
    // Reopens a task marked done, with a reason; the foreman marks, not reopens (docs/27).
    Permission.PROGRESS_REOPEN,
    Permission.WORKER_READ,
    Permission.WORKER_MANAGE,
    Permission.TIMESHEET_READ,
    Permission.TIMESHEET_RECORD,
    Permission.TIMESHEET_MANAGE,
    Permission.TIMESHEET_CORRECT,
    Permission.EXPENSE_READ,
    Permission.EXPENSE_RECORD,
    Permission.EXPENSE_MANAGE,
    Permission.JOURNAL_READ,
    Permission.JOURNAL_WRITE,
    Permission.JOURNAL_CLOSE,
    Permission.BUDGET_READ,
    Permission.BUDGET_MANAGE,
    // Safety (docs/36): reads the reports with the victims' names, follows them up.
    Permission.HSE_REPORT,
    Permission.HSE_READ,
    Permission.HSE_MANAGE,
    Permission.FILE_UPLOAD,
  ],

  /**
   * Chef de chantier — feeds the system from the field and fixes his crew's
   * entries. No access to budgets: he reports cost, he does not steer it.
   */
  [UserRole.FOREMAN]: [
    Permission.WORKSITE_READ,
    // The client's contacts, not its file: who to call when the site needs
    // the town hall is a field question.
    Permission.CLIENT_READ,
    // Who the deliveries come from, to receive them on site.
    Permission.SUPPLIER_READ,
    // What was ordered, to check a delivery against it — the quantities,
    // not the prices: those stay behind budget:read.
    Permission.PURCHASE_READ,
    // Receiving it is his job: what came, how much, on which delivery note.
    Permission.DELIVERY_RECORD,
    // What the contract asks of each task, to know what to build and measure —
    // its quantities, not its prices: those stay behind budget:read.
    Permission.CONTRACT_READ,
    // What was built today, and between which PK: the site's own measure.
    Permission.QUANTITY_RECORD,
    // What each task used of the materials, day by day (docs/25).
    Permission.CONSUMPTION_RECORD,
    // A machine's day on the worksite: hour meter, hours, diesel — never a price (docs/30).
    Permission.EQUIPMENT_LOG,
    // Which machines exist — not what they cost: money stays behind budget:read.
    Permission.EQUIPMENT_READ,
    // What the task needs, to receive it on site.
    Permission.MATERIAL_READ,
    Permission.PLAN_READ,
    Permission.PROGRESS_RECORD,
    Permission.WORKER_READ,
    Permission.TIMESHEET_READ,
    Permission.TIMESHEET_RECORD,
    Permission.TIMESHEET_MANAGE,
    Permission.EXPENSE_READ,
    Permission.EXPENSE_RECORD,
    // The day's page: he writes it; closing it is the site manager's.
    Permission.JOURNAL_READ,
    Permission.JOURNAL_WRITE,
    // Reports an accident when it happens, holds the safety talk; reads back his own reports only (docs/36 §5).
    Permission.HSE_REPORT,
    Permission.FILE_UPLOAD,
  ],

  /**
   * Ouvrier — records his own hours. Reading is additionally narrowed to his
   * own rows by the query handlers; a permission grants the verb, not the scope.
   */
  [UserRole.WORKER]: [
    Permission.WORKSITE_READ,
    Permission.TIMESHEET_READ,
    Permission.TIMESHEET_RECORD,
  ],
};

/** Every capability a role carries. Never empty for a known role. */
export function permissionsForRole(role: UserRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function roleHasPermission(role: UserRole, permission: Permission): boolean {
  return permissionsForRole(role).includes(permission);
}

/**
 * All-of semantics: a route listing several permissions demands every one of
 * them. Requiring more is the safe reading of an ambiguous `@RequirePermissions`.
 */
export function roleHasEveryPermission(
  role: UserRole,
  permissions: readonly Permission[],
): boolean {
  const granted = permissionsForRole(role);
  return permissions.every((permission) => granted.includes(permission));
}
