import { Permission } from '../enums/permission.enums';
import { UserRole } from '../enums/user.enums';
import { ROLE_PERMISSIONS } from './role-permissions';

/**
 * What one person may do, and where.
 *
 * A person holds one or more **accesses**. Each is a profile — a set of
 * permissions — on a scope: every worksite, or a list of them. The same person
 * can run one worksite and only read another.
 *
 * A permission is granted **on a worksite** when an access covering it has it;
 * it is granted **at all** when any access has it — that is what a permission
 * about the whole company (clients, workers, the fleet) needs.
 */
export interface IAccessScope {
  permissions: readonly Permission[];
  allWorksites: boolean;
  worksiteIds: readonly string[];
  /** The profile's name — to say who the person is (« Secrétaire »), not to decide anything. */
  profileName?: string;
}

/** The names of the profiles held, once each: « Chef de projet · Secrétaire ». */
export function profileNames(grant: IAccessGrant): string[] {
  return [...new Set(grant.accesses.flatMap((access) => (access.profileName ? [access.profileName] : [])))];
}

export interface IAccessGrant {
  accesses: readonly IAccessScope[];
}

const covers = (access: IAccessScope, worksiteId: string) =>
  access.allWorksites || access.worksiteIds.includes(worksiteId);

/** The permission, on that worksite when one is named, else anywhere. */
export function grantAllows(grant: IAccessGrant, permission: Permission, worksiteId?: string): boolean {
  return grant.accesses.some(
    (access) =>
      access.permissions.includes(permission) &&
      (worksiteId === undefined || covers(access, worksiteId)),
  );
}

/**
 * The permission on every worksite — the company's level. What belongs to the
 * company rather than to one worksite (a worker's rate, a machine's cost) is
 * read with this, never with a permission held on one worksite only.
 */
export function grantAllowsCompanyWide(grant: IAccessGrant, permission: Permission): boolean {
  return worksitesAllowed(grant, permission) === 'all';
}

export function grantAllowsEvery(
  grant: IAccessGrant,
  permissions: readonly Permission[],
  worksiteId?: string,
): boolean {
  return permissions.every((permission) => grantAllows(grant, permission, worksiteId));
}

/**
 * The worksites on which the permission holds: `'all'`, or their ids — for a
 * list to be narrowed to what the reader may see.
 */
export function worksitesAllowed(grant: IAccessGrant, permission: Permission): 'all' | string[] {
  const ids = new Set<string>();
  for (const access of grant.accesses) {
    if (!access.permissions.includes(permission)) {
      continue;
    }
    if (access.allWorksites) {
      return 'all';
    }
    access.worksiteIds.forEach((id) => ids.add(id));
  }
  return [...ids];
}

/** Every permission held somewhere — what an interface needs to hide what would answer 403. */
export function grantedPermissions(grant: IAccessGrant): Permission[] {
  const all = new Set<Permission>();
  grant.accesses.forEach((access) => access.permissions.forEach((permission) => all.add(permission)));
  return Object.values(Permission).filter((permission) => all.has(permission));
}

/**
 * The profiles every company starts with, made from the four former roles.
 *
 * Only the administrator's is locked: it holds every permission, present and
 * future, on every worksite — someone must always be able to manage accounts.
 * The others are starting points the administrator may change or delete.
 */
export interface IBaseProfile {
  key: UserRole;
  name: string;
  description: string;
  permissions: readonly Permission[];
  /** Whether an account migrated from that role keeps every worksite in scope. */
  allWorksites: boolean;
}

export const BASE_PROFILES: readonly IBaseProfile[] = [
  {
    key: UserRole.ADMIN,
    name: 'Administrateur',
    description: 'Tout, sur tous les chantiers — y compris les comptes et les profils.',
    permissions: ROLE_PERMISSIONS[UserRole.ADMIN],
    allWorksites: true,
  },
  {
    key: UserRole.SITE_MANAGER,
    name: 'Chef de projet',
    description: 'Dirige ses chantiers et leur argent ; ne gère pas les comptes.',
    permissions: ROLE_PERMISSIONS[UserRole.SITE_MANAGER],
    allWorksites: true,
  },
  {
    key: UserRole.FOREMAN,
    name: 'Chef de chantier',
    description: 'Le terrain : pointage, avancement, dépenses.',
    permissions: ROLE_PERMISSIONS[UserRole.FOREMAN],
    allWorksites: false,
  },
];

/**
 * Profiles every company is also given, for a party no role stands for: the
 * maître d'œuvre, an outside account. Found again by their key, not their
 * name — a company may rename one. Given on a list of worksites, like any.
 */
export interface IPresetProfile {
  key: 'engineer';
  name: string;
  description: string;
  permissions: readonly Permission[];
}

export const PRESET_PROFILES: readonly IPresetProfile[] = [
  {
    key: 'engineer',
    name: "Maître d'œuvre",
    description: 'Lit le chantier et ses attachements, et les vise pour le client.',
    permissions: [Permission.WORKSITE_READ, Permission.MEASUREMENT_READ, Permission.MEASUREMENT_SIGN],
  },
];

/**
 * The base profile of a role, or none: `worker` has none (PO, 2026-12-11 — a
 * worker has no account), nor has an unknown role. Never another profile in
 * its place: an account whose role has none gets no access from it.
 */
export function baseProfileFor(role: UserRole): IBaseProfile | null {
  return BASE_PROFILES.find((profile) => profile.key === role) ?? null;
}

/** What a role's base profile grants, on every worksite or on these — an account as migrated. */
export function baseGrant(role: UserRole, worksites: 'all' | readonly string[]): IAccessGrant {
  const base = baseProfileFor(role);
  if (!base) {
    return { accesses: [] };
  }
  return {
    accesses: [
      {
        permissions: base.permissions,
        allWorksites: worksites === 'all',
        worksiteIds: worksites === 'all' ? [] : worksites,
      },
    ],
  };
}
