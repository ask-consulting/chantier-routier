import { describe, expect, it } from 'vitest';
import { Permission } from '../enums/permission.enums';
import { grantAllows } from './access-grant';
import { EXTERNAL_PERMISSIONS, externalGrant, permissionsBeyondExternal } from './external-access';

describe('the boundary of an outside account', () => {
  it('holds no money, no pay, no people, no settings', () => {
    const never = [
      Permission.BUDGET_READ,
      Permission.BUDGET_MANAGE,
      Permission.PURCHASE_READ,
      Permission.EXPENSE_READ,
      Permission.WORKER_READ,
      Permission.TIMESHEET_READ,
      Permission.USER_READ,
      Permission.USER_MANAGE,
      Permission.ORGANIZATION_READ,
      Permission.ORGANIZATION_MANAGE,
      Permission.WORKSITE_MANAGE,
    ];
    expect(never.filter((permission) => EXTERNAL_PERMISSIONS.has(permission))).toEqual([]);
    expect(permissionsBeyondExternal([Permission.WORKSITE_READ, Permission.BUDGET_READ])).toEqual([
      Permission.BUDGET_READ,
    ]);
  });

  it('cuts a stored grant to the list, on named worksites only', () => {
    const grant = externalGrant({
      accesses: [
        { permissions: Object.values(Permission), allWorksites: true, worksiteIds: [] },
        { permissions: [Permission.WORKSITE_READ, Permission.BUDGET_READ], allWorksites: false, worksiteIds: ['A'] },
        { permissions: [Permission.BUDGET_READ], allWorksites: false, worksiteIds: ['B'] },
      ],
    });

    expect(grant.accesses).toEqual([{ permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['A'] }]);
    expect(grantAllows(grant, Permission.WORKSITE_READ, 'A')).toBe(true);
    expect(grantAllows(grant, Permission.WORKSITE_READ, 'B')).toBe(false);
    expect(grantAllows(grant, Permission.BUDGET_READ, 'A')).toBe(false);
  });
});
