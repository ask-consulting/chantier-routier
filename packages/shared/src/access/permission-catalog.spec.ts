import { describe, expect, it } from 'vitest';
import { Permission } from '../enums/permission.enums';
import { normalizePermissions, PERMISSION_CATALOG } from './permission-catalog';

describe('the permission catalogue', () => {
  it('holds every permission exactly once — a new one cannot be forgotten in the editor', () => {
    const listed = PERMISSION_CATALOG.flatMap((domain) => domain.permissions);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual([...Object.values(Permission)].sort());
  });

  it('keeps known permissions, once, in its own order', () => {
    expect(normalizePermissions(['budget:read', 'nope', 'worksite:read', 'budget:read'])).toEqual([
      Permission.WORKSITE_READ,
      Permission.BUDGET_READ,
    ]);
  });
});
