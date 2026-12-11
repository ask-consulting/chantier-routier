import { describe, expect, it } from 'vitest';
import { UserRole, type IAccessProfile, type IUser } from '@chantia/shared';
import { defaultProfile, offeredOnWorksite } from './worksite-members';

const profile = (id: string, baseKey: string | null, extra: Partial<IAccessProfile> = {}): IAccessProfile =>
  ({ id, name: id, isAdmin: false, baseKey, permissions: ['worksite:read'], description: null, userCount: 0, ...extra }) as IAccessProfile;
const account = (role: UserRole) => ({ id: 'u-1', role }) as IUser;

const ADMIN = profile('admin', 'admin', { isAdmin: true });
const LEAD = profile('lead', 'site_manager', { permissions: ['worker:manage'] as IAccessProfile['permissions'] });
const OUVRIER = profile('ouvrier', 'worker');
const CHEF = profile('chef', 'foreman');
const OWN = profile('own', null);

describe('the profile a person starts with on a worksite (#693: no base « Ouvrier »)', () => {
  it('a worker account, no base profile left: the first offered — never none', () => {
    expect(defaultProfile(account(UserRole.WORKER), [ADMIN, LEAD, OWN, CHEF])).toBe('own');
  });

  it('a worker account where the old « Ouvrier » still is: never that one', () => {
    expect(defaultProfile(account(UserRole.WORKER), [ADMIN, OUVRIER, CHEF])).toBe('chef');
  });

  it('the one made from the role, when offered', () => {
    expect(defaultProfile(account(UserRole.FOREMAN), [ADMIN, OWN, CHEF])).toBe('chef');
  });

  it('never one the list does not offer: not the administrator’s, not one that changes the company', () => {
    expect(defaultProfile(account(UserRole.SITE_MANAGER), [ADMIN, LEAD, CHEF])).toBe('chef');
    expect(defaultProfile(account(UserRole.WORKER), [ADMIN, LEAD])).toBeUndefined();
    expect(offeredOnWorksite([ADMIN, LEAD, OUVRIER, CHEF, OWN]).map((one) => one.id)).toEqual(['chef', 'own']);
  });
});
