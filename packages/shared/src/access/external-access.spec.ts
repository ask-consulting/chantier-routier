import { describe, expect, it } from 'vitest';
import { Permission } from '../enums/permission.enums';
import { grantAllows } from './access-grant';
import {
  EXTERNAL_PERMISSIONS,
  externalGrant,
  externalPermissionsFor,
  ExternalRole,
  externalRoleGrantedByAdministratorsOnly,
  permissionsBeyondExternal,
} from './external-access';
import { PRESET_PROFILES } from './access-grant';
import { grantedByAdministratorsOnly } from './permission-catalog';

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

  it('lets the engineer alone read and sign the measurement statements', () => {
    const engineer = externalPermissionsFor(ExternalRole.ENGINEER);
    expect(engineer.has(Permission.MEASUREMENT_SIGN)).toBe(true);
    expect(engineer.has(Permission.MEASUREMENT_READ)).toBe(true);
    expect(engineer.has(Permission.MEASUREMENT_MANAGE)).toBe(false);
    for (const role of [ExternalRole.OWNER, ExternalRole.INSPECTOR, ExternalRole.LABORATORY, null]) {
      expect([...externalPermissionsFor(role)]).toEqual([...EXTERNAL_PERMISSIONS]);
    }
    // No signing permission on the common list: it belongs to a role.
    expect(EXTERNAL_PERMISSIONS.has(Permission.MEASUREMENT_SIGN)).toBe(false);
  });

  it('leaves a laboratory given the maître d’œuvre’s profile with worksite:read alone', () => {
    const engineer = PRESET_PROFILES.find((profile) => profile.key === 'engineer')!;
    const grant = { accesses: [{ permissions: [...engineer.permissions], allWorksites: false, worksiteIds: ['ws-1'] }] };

    expect(externalGrant(grant, ExternalRole.LABORATORY).accesses[0]!.permissions).toEqual([Permission.WORKSITE_READ]);
    expect(externalGrant(grant, null).accesses[0]!.permissions).toEqual([Permission.WORKSITE_READ]);
    expect(externalGrant(grant, ExternalRole.ENGINEER).accesses[0]!.permissions).toEqual([...engineer.permissions]);
    expect(permissionsBeyondExternal([...engineer.permissions], ExternalRole.INSPECTOR)).toEqual([
      Permission.MEASUREMENT_READ,
      Permission.MEASUREMENT_SIGN,
    ]);
    expect(permissionsBeyondExternal([...engineer.permissions], ExternalRole.ENGINEER)).toEqual([]);
  });

  it('keeps the client’s signature an administrator’s to give, like the company’s privileges', () => {
    expect(grantedByAdministratorsOnly([Permission.MEASUREMENT_SIGN])).toBe(true);
    expect(grantedByAdministratorsOnly([Permission.USER_MANAGE])).toBe(true);
    expect(grantedByAdministratorsOnly([Permission.MEASUREMENT_READ, Permission.MEASUREMENT_MANAGE])).toBe(false);
  });
});

describe('externalRoleGrantedByAdministratorsOnly (4b)', () => {
  it('is the engineer’s role alone: the one that opens more than the common boundary', () => {
    expect(externalRoleGrantedByAdministratorsOnly(ExternalRole.ENGINEER)).toBe(true);
    for (const role of [ExternalRole.OWNER, ExternalRole.INSPECTOR, ExternalRole.LABORATORY, null, undefined]) {
      expect(externalRoleGrantedByAdministratorsOnly(role)).toBe(false);
    }
  });
});
