import { describe, expect, it } from 'vitest';
import { Permission } from '../enums/permission.enums';
import { needsWorksite, normalizePermissions, PERMISSION_CATALOG } from './permission-catalog';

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

  it('keeps known permissions, once, in its own order', () => {
    expect(normalizePermissions(['budget:read', 'nope', 'worksite:read', 'budget:read'])).toEqual([
      Permission.WORKSITE_READ,
      Permission.BUDGET_READ,
    ]);
  });
});
