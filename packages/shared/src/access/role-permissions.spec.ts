import { describe, expect, it } from 'vitest';
import { Permission } from '../enums/permission.enums';
import { UserRole } from '../enums/user.enums';
import { EXTERNAL_PERMISSIONS, EXTERNAL_PERMISSIONS_BY_ROLE } from './external-access';
import { PERMISSION_CATALOG } from './permission-catalog';
import {
  ROLE_PERMISSIONS,
  permissionsForRole,
  roleHasEveryPermission,
  roleHasPermission,
} from './role-permissions';

describe('ROLE_PERMISSIONS', () => {
  it('covers every role but worker, which grants nothing (PO, 2026-12-11)', () => {
    for (const role of Object.values(UserRole).filter((role) => role !== UserRole.WORKER)) {
      expect(permissionsForRole(role).length).toBeGreaterThan(0);
    }
    expect(permissionsForRole(UserRole.WORKER)).toEqual([]);
  });

  it('grants the admin every declared permission', () => {
    expect([...ROLE_PERMISSIONS[UserRole.ADMIN]].sort()).toEqual(
      [...Object.values(Permission)].sort(),
    );
  });

  it('lists no permission twice', () => {
    for (const role of Object.values(UserRole)) {
      const granted = permissionsForRole(role);
      expect(new Set(granted).size).toBe(granted.length);
    }
  });

  it('keeps account management to the admin alone', () => {
    for (const role of Object.values(UserRole)) {
      expect(roleHasPermission(role, Permission.USER_MANAGE)).toBe(role === UserRole.ADMIN);
    }
  });

  it('hides money from the field roles', () => {
    expect(roleHasPermission(UserRole.FOREMAN, Permission.BUDGET_READ)).toBe(false);
    expect(roleHasPermission(UserRole.WORKER, Permission.BUDGET_READ)).toBe(false);
    expect(roleHasPermission(UserRole.SITE_MANAGER, Permission.BUDGET_READ)).toBe(true);
  });

  it('lets every role with permissions read the worksites it works on', () => {
    for (const role of Object.values(UserRole).filter((role) => role !== UserRole.WORKER)) {
      expect(roleHasPermission(role, Permission.WORKSITE_READ)).toBe(true);
    }
  });
});

describe('client permissions', () => {
  it('lets the office manage the contract schedule, and the foreman only read it', () => {
    expect(roleHasPermission(UserRole.SITE_MANAGER, Permission.CONTRACT_MANAGE)).toBe(true);
    expect(roleHasPermission(UserRole.FOREMAN, Permission.CONTRACT_READ)).toBe(true);
    expect(roleHasPermission(UserRole.FOREMAN, Permission.CONTRACT_MANAGE)).toBe(false);
    expect(roleHasPermission(UserRole.WORKER, Permission.CONTRACT_READ)).toBe(false);
    expect(roleHasPermission(UserRole.FOREMAN, Permission.QUANTITY_RECORD)).toBe(true);
    expect(roleHasPermission(UserRole.WORKER, Permission.QUANTITY_RECORD)).toBe(false);
    // What a task used: the foreman, the site manager, the admin — not a worker (docs/25 §3).
    expect(roleHasPermission(UserRole.FOREMAN, Permission.CONSUMPTION_RECORD)).toBe(true);
    expect(roleHasPermission(UserRole.SITE_MANAGER, Permission.CONSUMPTION_RECORD)).toBe(true);
    expect(roleHasPermission(UserRole.ADMIN, Permission.CONSUMPTION_RECORD)).toBe(true);
    expect(roleHasPermission(UserRole.WORKER, Permission.CONSUMPTION_RECORD)).toBe(false);
    // A machine's day on the worksite: the same hands as the consumptions (docs/30).
    expect(roleHasPermission(UserRole.FOREMAN, Permission.EQUIPMENT_LOG)).toBe(true);
    expect(roleHasPermission(UserRole.SITE_MANAGER, Permission.EQUIPMENT_LOG)).toBe(true);
    expect(roleHasPermission(UserRole.ADMIN, Permission.EQUIPMENT_LOG)).toBe(true);
    expect(roleHasPermission(UserRole.WORKER, Permission.EQUIPMENT_LOG)).toBe(false);
    // Correcting what was recorded is the site manager's, as for the roll call.
    expect(roleHasPermission(UserRole.SITE_MANAGER, Permission.QUANTITY_CORRECT)).toBe(true);
    expect(roleHasPermission(UserRole.FOREMAN, Permission.QUANTITY_CORRECT)).toBe(false);
  });

  it('lets the office manage clients, and the foreman only read them', () => {
    expect(roleHasPermission(UserRole.SITE_MANAGER, Permission.CLIENT_MANAGE)).toBe(true);
    expect(roleHasPermission(UserRole.FOREMAN, Permission.CLIENT_READ)).toBe(true);
    expect(roleHasPermission(UserRole.FOREMAN, Permission.CLIENT_MANAGE)).toBe(false);
  });

  it('keeps clients away from a worker account', () => {
    expect(roleHasPermission(UserRole.WORKER, Permission.CLIENT_READ)).toBe(false);
  });
});

describe('equipment permissions', () => {
  it('lets the office manage the fleet, and the foreman only see it', () => {
    expect(roleHasPermission(UserRole.SITE_MANAGER, Permission.EQUIPMENT_MANAGE)).toBe(true);
    expect(roleHasPermission(UserRole.FOREMAN, Permission.EQUIPMENT_READ)).toBe(true);
    expect(roleHasPermission(UserRole.FOREMAN, Permission.EQUIPMENT_MANAGE)).toBe(false);
    expect(roleHasPermission(UserRole.WORKER, Permission.EQUIPMENT_READ)).toBe(false);
  });

  it('keeps correcting the planning’s past to the admin alone', () => {
    for (const role of Object.values(UserRole)) {
      expect(roleHasPermission(role, Permission.EQUIPMENT_CORRECT_HISTORY)).toBe(
        role === UserRole.ADMIN,
      );
    }
  });
});

describe('safety permissions (docs/36 §5)', () => {
  const HSE = [Permission.HSE_REPORT, Permission.HSE_READ, Permission.HSE_MANAGE];
  const held = (role: UserRole) => HSE.filter((permission) => ROLE_PERMISSIONS[role].includes(permission));

  it('lets the foreman report, the site manager and the admin report, read and manage — a worker nothing', () => {
    expect(held(UserRole.ADMIN)).toEqual(HSE);
    expect(held(UserRole.SITE_MANAGER)).toEqual(HSE);
    expect(held(UserRole.FOREMAN)).toEqual([Permission.HSE_REPORT]);
    expect(held(UserRole.WORKER)).toEqual([]);
  });

  it('never opens a safety report to an outside party, whatever its role', () => {
    for (const permission of HSE) {
      expect(EXTERNAL_PERMISSIONS.has(permission)).toBe(false);
      for (const allowed of Object.values(EXTERNAL_PERMISSIONS_BY_ROLE)) {
        expect(allowed.has(permission)).toBe(false);
      }
    }
  });
});

describe('journal permissions (docs/19)', () => {
  const JOURNAL = [Permission.JOURNAL_READ, Permission.JOURNAL_WRITE, Permission.JOURNAL_CLOSE];
  const held = (role: UserRole) => JOURNAL.filter((permission) => ROLE_PERMISSIONS[role].includes(permission));

  it('lets the site manager write and close the day, the foreman write it, a worker nothing', () => {
    expect(held(UserRole.ADMIN)).toEqual(JOURNAL);
    expect(held(UserRole.SITE_MANAGER)).toEqual(JOURNAL);
    expect(held(UserRole.FOREMAN)).toEqual([Permission.JOURNAL_READ, Permission.JOURNAL_WRITE]);
    expect(held(UserRole.WORKER)).toEqual([]);
  });

  it('gives an outside party no access to the journal in this step', () => {
    for (const permission of JOURNAL) {
      expect(EXTERNAL_PERMISSIONS.has(permission)).toBe(false);
    }
  });

  it('shows them on the worksite, in their own domain, from reading to closing', () => {
    const domain = PERMISSION_CATALOG.find((entry) => entry.key === 'journal');
    expect(domain).toEqual({ key: 'journal', scope: 'worksite', permissions: JOURNAL });
  });
});

describe('material permissions', () => {
  it('lets the office extend the catalog, and the foreman only read it', () => {
    expect(roleHasPermission(UserRole.SITE_MANAGER, Permission.MATERIAL_MANAGE)).toBe(true);
    expect(roleHasPermission(UserRole.FOREMAN, Permission.MATERIAL_READ)).toBe(true);
    expect(roleHasPermission(UserRole.FOREMAN, Permission.MATERIAL_MANAGE)).toBe(false);
    expect(roleHasPermission(UserRole.WORKER, Permission.MATERIAL_READ)).toBe(false);
  });
});

describe('roleHasEveryPermission', () => {
  it('requires all of the listed permissions', () => {
    expect(
      roleHasEveryPermission(UserRole.FOREMAN, [
        Permission.TIMESHEET_READ,
        Permission.TIMESHEET_RECORD,
      ]),
    ).toBe(true);

    expect(
      roleHasEveryPermission(UserRole.FOREMAN, [
        Permission.TIMESHEET_READ,
        Permission.EXPENSE_MANAGE,
      ]),
    ).toBe(false);
  });

  it('is satisfied by an empty requirement', () => {
    expect(roleHasEveryPermission(UserRole.WORKER, [])).toBe(true);
  });

  it('lets the people who plan change plans, and the field only read them', () => {
    expect(roleHasPermission(UserRole.SITE_MANAGER, Permission.PLAN_MANAGE)).toBe(true);
    expect(roleHasPermission(UserRole.FOREMAN, Permission.PLAN_READ)).toBe(true);
    expect(roleHasPermission(UserRole.FOREMAN, Permission.PLAN_MANAGE)).toBe(false);
    expect(roleHasPermission(UserRole.WORKER, Permission.PLAN_READ)).toBe(false);
  });

  it('lets the field enter progress, but not a worker', () => {
    expect(roleHasPermission(UserRole.FOREMAN, Permission.PROGRESS_RECORD)).toBe(true);
    expect(roleHasPermission(UserRole.SITE_MANAGER, Permission.PROGRESS_RECORD)).toBe(true);
    expect(roleHasPermission(UserRole.WORKER, Permission.PROGRESS_RECORD)).toBe(false);
  });

  it('lets the foreman validate a roll call, and only the office correct it afterwards', () => {
    expect(roleHasPermission(UserRole.FOREMAN, Permission.TIMESHEET_MANAGE)).toBe(true);
    expect(roleHasPermission(UserRole.FOREMAN, Permission.TIMESHEET_CORRECT)).toBe(false);
    expect(roleHasPermission(UserRole.SITE_MANAGER, Permission.TIMESHEET_CORRECT)).toBe(true);
    expect(roleHasPermission(UserRole.ADMIN, Permission.TIMESHEET_CORRECT)).toBe(true);
    expect(roleHasPermission(UserRole.WORKER, Permission.TIMESHEET_CORRECT)).toBe(false);
  });
});
