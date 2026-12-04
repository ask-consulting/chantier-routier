import type { IAccessGrant, UserRole } from '@chantia/shared';

/**
 * Where the guard finds what a person may do. Declared here, by its consumer;
 * the access module provides it — this folder knows nothing of profiles.
 */
export const ACCESS_GRANTS = Symbol('AccessGrants');

export interface AccessGrants {
  grantFor(userId: string): Promise<IAccessGrant>;
  /** Accesses or profiles changed: forget what was loaded. */
  changed(): void;
}

/**
 * How identity keeps an account's accesses in step with its role, while the
 * role is still how an account is created: an invitation names one.
 */
export const ACCESS_SYNC = Symbol('AccessSync');

export interface AccessSync {
  /** Gives the account its role's base profile — keeping the worksites it already had. */
  fromRole(user: { id: string; organizationId: string; role: UserRole }): Promise<void>;
  /** The account is gone: so are its accesses. */
  forget(userId: string): Promise<void>;
}
