import {
  EXTERNAL_PERMISSIONS,
  PERMISSION_CATALOG,
  Permission,
  type IAccessProfile,
  type PermissionScope,
  externalPermissionsFor,
  type ExternalRole,
} from '@chantia/shared';

/** The message key of a permission: `worksite:read` → `worksite_read`. */
export const permissionKey = (permission: Permission): string => permission.replace(/[:-]/g, '_');

/** The catalogue, split by scope: what holds on a worksite, then on the company. */
export const CATALOG_BY_SCOPE: readonly { scope: PermissionScope; domains: typeof PERMISSION_CATALOG }[] = (
  ['worksite', 'company'] as const
).map((scope) => ({ scope, domains: PERMISSION_CATALOG.filter((domain) => domain.scope === scope) }));

/**
 * Correcting a report sends it back whole, so `hse:manage` means nothing
 * without `hse:read` (docs/36 §2.3): the two are ticked together, and the
 * editor says so — reading shows the names of the injured and the photos.
 */
export const managesWithoutReading = (chosen: ReadonlySet<Permission>): boolean =>
  chosen.has(Permission.HSE_MANAGE) && !chosen.has(Permission.HSE_READ);

/** Ticks or unticks; ticking `hse:manage` ticks `hse:read` too, unticking `hse:read` unticks `hse:manage`. */
export function togglePermission(
  current: ReadonlySet<Permission>,
  permission: Permission,
): Set<Permission> {
  const next = new Set(current);
  if (!next.delete(permission)) {
    next.add(permission);
  }
  if (permission === Permission.HSE_MANAGE && next.has(permission)) {
    next.add(Permission.HSE_READ);
  }
  if (permission === Permission.HSE_READ && !next.has(permission)) {
    next.delete(Permission.HSE_MANAGE);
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

export type AccountState = 'active' | 'inactive' | 'all';

export interface UserFilters {
  /** Name or e-mail, any case, any accent. */
  search: string;
  state: AccountState;
  /** Holds this profile, in any of its accesses. Empty: any. */
  profileId: string;
  /** May act on this worksite — named, or through « every worksite ». Empty: any. */
  worksiteId: string;
}

export const NO_FILTERS: UserFilters = { search: '', state: 'active', profileId: '', worksiteId: '' };

const fold = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();

/**
 * The accounts a filter bar keeps. On the client: a company has a few dozen
 * accounts, and the list is loaded whole anyway to show everybody's accesses.
 */
export function filterUsers<U extends { id: string; firstName: string; lastName: string; email: string; active: boolean }>(
  users: readonly U[],
  accessesOf: (userId: string) => readonly { profileId: string; allWorksites: boolean; worksiteIds: readonly string[] }[],
  filters: UserFilters,
): U[] {
  const words = fold(filters.search).split(/\s+/).filter(Boolean);
  return users.filter((user) => {
    if (filters.state !== 'all' && user.active !== (filters.state === 'active')) {
      return false;
    }
    const haystack = fold(`${user.firstName} ${user.lastName} ${user.email}`);
    if (!words.every((word) => haystack.includes(word))) {
      return false;
    }
    const accesses = accessesOf(user.id);
    if (filters.profileId && !accesses.some((access) => access.profileId === filters.profileId)) {
      return false;
    }
    return (
      !filters.worksiteId ||
      accesses.some((access) => access.allWorksites || access.worksiteIds.includes(filters.worksiteId))
    );
  });
}

/**
 * A profile an outside party in that role may hold (#167): not the
 * administrator's, and nothing beyond its role's boundary — the engineer's
 * takes the measurements, a laboratory's does not. No role: the strictest.
 * The API refuses the rest anyway; this only spares the choice.
 */
export function fitsOutsideParty(
  profile: Pick<IAccessProfile, 'isAdmin' | 'permissions'>,
  role: ExternalRole | null = null,
): boolean {
  const boundary = externalPermissionsFor(role);
  return !profile.isAdmin && profile.permissions.length > 0 && profile.permissions.every((permission) => boundary.has(permission));
}

/** The profile offered when the company has none an outside party may hold yet. */
export const OUTSIDE_READER_PROFILE = {
  permissions: [...EXTERNAL_PERMISSIONS],
} as const;
