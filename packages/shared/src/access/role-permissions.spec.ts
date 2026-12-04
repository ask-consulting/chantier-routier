import { describe, expect, it } from 'vitest';
import { Permission } from '../enums/permission.enums';
import { UserRole } from '../enums/user.enums';
import {
  ROLE_PERMISSIONS,
  permissionsForRole,
  roleHasEveryPermission,
  roleHasPermission,
} from './role-permissions';

describe('ROLE_PERMISSIONS', () => {
  it('covers every role', () => {
    for (const role of Object.values(UserRole)) {
      expect(permissionsForRole(role).length).toBeGreaterThan(0);
    }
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

  it('lets every role read the worksites it works on', () => {
    for (const role of Object.values(UserRole)) {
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
