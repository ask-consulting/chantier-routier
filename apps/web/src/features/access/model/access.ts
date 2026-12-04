import { PERMISSION_CATALOG, type Permission, type PermissionScope } from '@chantia/shared';

/** The message key of a permission: `worksite:read` → `worksite_read`. */
export const permissionKey = (permission: Permission): string => permission.replace(/[:-]/g, '_');

/** The catalogue, split by scope: what holds on a worksite, then on the company. */
export const CATALOG_BY_SCOPE: readonly { scope: PermissionScope; domains: typeof PERMISSION_CATALOG }[] = (
  ['worksite', 'company'] as const
).map((scope) => ({ scope, domains: PERMISSION_CATALOG.filter((domain) => domain.scope === scope) }));

export function togglePermission(
  current: ReadonlySet<Permission>,
  permission: Permission,
): Set<Permission> {
  const next = new Set(current);
  if (!next.delete(permission)) {
    next.add(permission);
  }
  return next;
}

/** « Route RR 117, Villa R+1 », « 3 chantiers », or nothing — the scope of an access, in a line. */
export function scopeSummary(
  worksiteIds: readonly string[],
  names: ReadonlyMap<string, string>,
  many: (count: number) => string,
): string {
  const known = worksiteIds.map((id) => names.get(id)).filter((name): name is string => Boolean(name));
  return known.length > 2 ? many(known.length) : known.join(', ');
}
