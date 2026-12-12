import { describe, expect, it } from 'vitest';
import { Permission } from '../enums/permission.enums';
import { UserRole } from '../enums/user.enums';
import { COMPANY_PRIVILEGES, grantedByAdministratorsOnly, HSE_MANAGE_NEEDS_READ, managesHseWithoutReading, needsWorksite, normalizePermissions, PERMISSION_CATALOG } from './permission-catalog';
import { permissionsForRole } from './role-permissions';

describe('the permission catalogue', () => {
  it('holds every permission exactly once — a new one cannot be forgotten in the editor', () => {
    const listed = PERMISSION_CATALOG.flatMap((domain) => domain.permissions);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual([...Object.values(Permission)].sort());
  });

  it('wants a worksite for an access that grants something on one', () => {
    const lead = [Permission.WORKSITE_READ, Permission.TIMESHEET_MANAGE];
    const secretary = [Permission.CLIENT_MANAGE, Permission.WORKER_MANAGE];
    expect(needsWorksite(lead, { allWorksites: false, worksiteIds: [] })).toBe(true);
    expect(needsWorksite(lead, { allWorksites: false, worksiteIds: ['A'] })).toBe(false);
    expect(needsWorksite(lead, { allWorksites: true, worksiteIds: [] })).toBe(false);
    expect(needsWorksite(secretary, { allWorksites: false, worksiteIds: [] })).toBe(false);
  });

  it('holds the pay as a privilege of the company, its read included — and no other read', () => {
    expect(COMPANY_PRIVILEGES.has(Permission.PAYROLL_READ)).toBe(true);
    expect(COMPANY_PRIVILEGES.has(Permission.PAYROLL_MANAGE)).toBe(true);
    expect([...COMPANY_PRIVILEGES].filter((permission) => permission.endsWith(':read'))).toEqual([Permission.PAYROLL_READ]);
    expect(COMPANY_PRIVILEGES.has(Permission.WORKER_READ)).toBe(false);
    expect(COMPANY_PRIVILEGES.has(Permission.BUDGET_READ)).toBe(false);
    expect(grantedByAdministratorsOnly([Permission.PAYROLL_READ])).toBe(true);
  });

  it('tells a profile that manages safety reports without reading them — no base profile does', () => {
    expect(managesHseWithoutReading([Permission.HSE_MANAGE, Permission.HSE_REPORT])).toBe(true);
    expect(managesHseWithoutReading([Permission.HSE_MANAGE, Permission.HSE_READ])).toBe(false);
    expect(managesHseWithoutReading([Permission.HSE_READ])).toBe(false);
    expect(managesHseWithoutReading([])).toBe(false);
    expect(Object.values(UserRole).filter((role) => managesHseWithoutReading(permissionsForRole(role)))).toEqual([]);
    expect(HSE_MANAGE_NEEDS_READ).toBe('access.errors.manageNeedsRead');
  });

  it('keeps known permissions, once, in its own order', () => {
    expect(normalizePermissions(['budget:read', 'nope', 'worksite:read', 'budget:read'])).toEqual([
      Permission.WORKSITE_READ,
      Permission.BUDGET_READ,
    ]);
  });
});
