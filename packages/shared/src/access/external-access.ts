import { Permission } from '../enums/permission.enums';
import type { IAccessGrant } from './access-grant';

/** Staff, or an outside party: the latter only ever holds `EXTERNAL_PERMISSIONS`. */
export enum UserKind {
  STAFF = 'staff',
  EXTERNAL = 'external',
}

/**
 * Who an outside party is on a worksite (docs/02 §3.17). Not staff: never
 * paid, never timed, never counted among the company's seats.
 */
export enum ExternalRole {
  /** Maître d'ouvrage: the client who commissions the work. */
  OWNER = 'owner',
  /** Maître d'œuvre or bureau d'études: designs and supervises it. */
  ENGINEER = 'engineer',
  /** Bureau de contrôle: inspects it. */
  INSPECTOR = 'inspector',
  /** Laboratoire: tests materials and layers. */
  LABORATORY = 'laboratory',
}

/**
 * Everything an outside party may ever hold. Reading the worksite and signing
 * off what is theirs to sign — never money, pay, people's rates, the company's
 * settings or its accounts. A permission not listed here is refused to an
 * outside account however a profile is set up: the list is the boundary, the
 * profile only chooses within it.
 *
 * Signing permissions (a control, a layer's reception, a measurement, minutes)
 * are not on it: each is given to the one role whose signature it is, in
 * `EXTERNAL_PERMISSIONS_BY_ROLE`.
 */
export const EXTERNAL_PERMISSIONS: ReadonlySet<Permission> = new Set([Permission.WORKSITE_READ]);

/**
 * What one outside role may hold besides `EXTERNAL_PERMISSIONS`: signing is
 * the party's whose signature it is. The engineer (maître d'œuvre) reads and
 * signs the measurement statements for the client; a laboratory or an
 * inspector does not — whatever profile it is given, it keeps the common
 * boundary alone.
 */
export const EXTERNAL_PERMISSIONS_BY_ROLE: Readonly<Record<ExternalRole, ReadonlySet<Permission>>> = {
  [ExternalRole.OWNER]: new Set(),
  [ExternalRole.ENGINEER]: new Set([Permission.MEASUREMENT_READ, Permission.MEASUREMENT_SIGN]),
  [ExternalRole.INSPECTOR]: new Set(),
  [ExternalRole.LABORATORY]: new Set(),
};

/**
 * Whether naming an outside party to this role is an administrator's to do:
 * a role that opens more than the common boundary (4b: the engineer's, with
 * the measurements). Given by an account manager, it would let them open
 * what no administrator chose.
 */
export function externalRoleGrantedByAdministratorsOnly(role: ExternalRole | null | undefined): boolean {
  return role != null && EXTERNAL_PERMISSIONS_BY_ROLE[role].size > 0;
}

/** Everything an outside party in that role may hold; no role known, the common boundary alone. */
export function externalPermissionsFor(role: ExternalRole | null): ReadonlySet<Permission> {
  const own = role ? EXTERNAL_PERMISSIONS_BY_ROLE[role] : undefined;
  return own && own.size > 0 ? new Set([...EXTERNAL_PERMISSIONS, ...own]) : EXTERNAL_PERMISSIONS;
}

/** The permissions of a set an outside account in that role could never hold; no role, the strictest. */
export function permissionsBeyondExternal(permissions: readonly Permission[], role: ExternalRole | null = null): Permission[] {
  const boundary = externalPermissionsFor(role);
  return permissions.filter((permission) => !boundary.has(permission));
}

/**
 * An outside account's grant, cut to the boundary whatever was stored: only
 * permissions on the list, only on worksites named — never « every worksite ».
 * Accesses left with nothing are dropped.
 */
export function externalGrant(grant: IAccessGrant, role: ExternalRole | null = null): IAccessGrant {
  const boundary = externalPermissionsFor(role);
  return {
    accesses: grant.accesses
      .filter((access) => !access.allWorksites && access.worksiteIds.length > 0)
      .map((access) => ({
        ...access,
        permissions: access.permissions.filter((permission) => boundary.has(permission)),
      }))
      .filter((access) => access.permissions.length > 0),
  };
}
