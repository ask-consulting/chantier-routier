import { describe, expect, it } from 'vitest';
import { Permission } from '../enums/permission.enums';
import { UserRole } from '../enums/user.enums';
import {
  BASE_PROFILES,
  baseGrant,
  baseProfileFor,
  grantAllows,
  grantAllowsCompanyWide,
  grantAllowsEvery,
  grantedPermissions,
  profileNames,
  worksitesAllowed,
  type IAccessGrant,
} from './access-grant';
import { ROLE_PERMISSIONS } from './role-permissions';

/** Sami: project lead on A, plain reader on B; secretary-like rights on the company. */
const sami: IAccessGrant = {
  accesses: [
    { permissions: [Permission.WORKSITE_READ, Permission.TIMESHEET_MANAGE], allWorksites: false, worksiteIds: ['A'] },
    { permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['B'] },
    { permissions: [Permission.CLIENT_MANAGE], allWorksites: false, worksiteIds: [] },
  ],
};
const admin: IAccessGrant = {
  accesses: [{ permissions: Object.values(Permission), allWorksites: true, worksiteIds: [] }],
};

describe('an access grant', () => {
  it('allows a permission on the worksites its access covers, and only there', () => {
    expect(grantAllows(sami, Permission.TIMESHEET_MANAGE, 'A')).toBe(true);
    expect(grantAllows(sami, Permission.TIMESHEET_MANAGE, 'B')).toBe(false);
    expect(grantAllows(sami, Permission.WORKSITE_READ, 'B')).toBe(true);
    expect(grantAllows(sami, Permission.WORKSITE_READ, 'C')).toBe(false);
  });

  it('allows a permission held anywhere when no worksite is named', () => {
    expect(grantAllows(sami, Permission.CLIENT_MANAGE)).toBe(true);
    expect(grantAllows(sami, Permission.TIMESHEET_MANAGE)).toBe(true);
    expect(grantAllows(sami, Permission.USER_MANAGE)).toBe(false);
    expect(grantAllows({ accesses: [] }, Permission.WORKSITE_READ)).toBe(false);
  });

  it('needs every permission, on the same worksite', () => {
    expect(grantAllowsEvery(sami, [Permission.WORKSITE_READ, Permission.TIMESHEET_MANAGE], 'A')).toBe(true);
    expect(grantAllowsEvery(sami, [Permission.WORKSITE_READ, Permission.TIMESHEET_MANAGE], 'B')).toBe(false);
    expect(grantAllowsEvery(admin, Object.values(Permission), 'anything')).toBe(true);
  });

  it('lists the worksites a permission holds on', () => {
    expect(worksitesAllowed(sami, Permission.WORKSITE_READ)).toEqual(['A', 'B']);
    expect(worksitesAllowed(sami, Permission.TIMESHEET_MANAGE)).toEqual(['A']);
    expect(worksitesAllowed(sami, Permission.BUDGET_READ)).toEqual([]);
    expect(worksitesAllowed(admin, Permission.BUDGET_READ)).toBe('all');
  });

  it('lists every permission held, in a stable order', () => {
    expect(grantedPermissions(sami)).toEqual([
      Permission.WORKSITE_READ,
      Permission.CLIENT_MANAGE,
      Permission.TIMESHEET_MANAGE,
    ]);
  });
});

describe('profile names', () => {
  it('lists the profiles held, once each', () => {
    expect(
      profileNames({
        accesses: [
          { permissions: [], allWorksites: false, worksiteIds: ['A'], profileName: 'Chef de chantier' },
          { permissions: [], allWorksites: false, worksiteIds: ['B'], profileName: 'Chef de chantier' },
          { permissions: [], allWorksites: true, worksiteIds: [], profileName: 'Secrétaire' },
          { permissions: [], allWorksites: true, worksiteIds: [] },
        ],
      }),
    ).toEqual(['Chef de chantier', 'Secrétaire']);
  });
});

describe('the base profiles', () => {
  it('are three former roles, with the same permissions — no Ouvrier (PO, 2026-12-11)', () => {
    for (const profile of BASE_PROFILES) {
      expect(profile.permissions).toEqual(ROLE_PERMISSIONS[profile.key]);
    }
    expect(BASE_PROFILES.map((profile) => profile.name)).toEqual(['Administrateur', 'Chef de projet', 'Chef de chantier']);
    expect(BASE_PROFILES.map((profile) => profile.key)).not.toContain(UserRole.WORKER);
  });

  it('keep every worksite in scope for the administrator and the project lead only', () => {
    expect(BASE_PROFILES.filter((profile) => profile.allWorksites).map((profile) => profile.key)).toEqual([
      UserRole.ADMIN,
      UserRole.SITE_MANAGER,
    ]);
  });

  it('give no profile for worker nor for an unknown role — never another one in its place', () => {
    expect(baseProfileFor(UserRole.WORKER)).toBeNull();
    expect(baseProfileFor('nobody' as UserRole)).toBeNull();
    expect(baseGrant(UserRole.WORKER, 'all')).toEqual({ accesses: [] });
    expect(baseGrant(UserRole.WORKER, ['ws'])).toEqual({ accesses: [] });
    for (const role of [UserRole.ADMIN, UserRole.SITE_MANAGER, UserRole.FOREMAN]) {
      expect(baseProfileFor(role)?.key).toBe(role);
    }
  });

  it('give an account as migrated: its role’s permissions, on every worksite or a list', () => {
    expect(grantAllows(baseGrant(UserRole.FOREMAN, ['A']), Permission.TIMESHEET_MANAGE, 'A')).toBe(true);
    expect(grantAllows(baseGrant(UserRole.FOREMAN, ['A']), Permission.TIMESHEET_MANAGE, 'B')).toBe(false);
    expect(worksitesAllowed(baseGrant(UserRole.ADMIN, 'all'), Permission.USER_MANAGE)).toBe('all');
  });
});

describe('grantAllowsCompanyWide', () => {
  const on = (allWorksites: boolean, worksiteIds: string[] = []) => ({
    accesses: [{ permissions: [Permission.BUDGET_READ], allWorksites, worksiteIds }],
  });

  it('holds only on every worksite, never on a list of them', () => {
    expect(grantAllowsCompanyWide(on(true), Permission.BUDGET_READ)).toBe(true);
    expect(grantAllowsCompanyWide(on(false, ['ws-1', 'ws-2']), Permission.BUDGET_READ)).toBe(false);
    expect(grantAllowsCompanyWide(on(true), Permission.BUDGET_MANAGE)).toBe(false);
  });

  it('never adds up two accesses: every worksite without the budget, the budget on a list', () => {
    const mixed = {
      accesses: [
        { permissions: [Permission.WORKSITE_READ], allWorksites: true, worksiteIds: [] },
        { permissions: [Permission.BUDGET_READ], allWorksites: false, worksiteIds: ['ws-1'] },
      ],
    };

    expect(grantAllowsCompanyWide(mixed, Permission.BUDGET_READ)).toBe(false);
    expect(grantAllowsCompanyWide(mixed, Permission.WORKSITE_READ)).toBe(true);
    expect(grantAllows(mixed, Permission.BUDGET_READ, 'ws-1')).toBe(true);
    expect(grantAllows(mixed, Permission.BUDGET_READ, 'ws-2')).toBe(false);
  });
});
