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
 * join this list with the documents they sign.
 */
export const EXTERNAL_PERMISSIONS: ReadonlySet<Permission> = new Set([Permission.WORKSITE_READ]);

/** The permissions of a set an outside account could never hold. */
export function permissionsBeyondExternal(permissions: readonly Permission[]): Permission[] {
  return permissions.filter((permission) => !EXTERNAL_PERMISSIONS.has(permission));
}

/**
 * An outside account's grant, cut to the boundary whatever was stored: only
 * permissions on the list, only on worksites named — never « every worksite ».
 * Accesses left with nothing are dropped.
 */
export function externalGrant(grant: IAccessGrant): IAccessGrant {
  return {
    accesses: grant.accesses
      .filter((access) => !access.allWorksites && access.worksiteIds.length > 0)
      .map((access) => ({
        ...access,
        permissions: access.permissions.filter((permission) => EXTERNAL_PERMISSIONS.has(permission)),
      }))
      .filter((access) => access.permissions.length > 0),
  };
}
