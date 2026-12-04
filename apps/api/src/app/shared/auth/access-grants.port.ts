import type { IAccessGrant, IUserAccess, UserRole } from '@chantia/shared';

/**
 * Where the guard finds what a person may do. Declared here, by its consumer;
 * the access module provides it — this folder knows nothing of profiles.
 */
export const ACCESS_GRANTS = Symbol('AccessGrants');

/** Whether the account may still sign in, and what it may do. */
export interface IAccountStanding {
  /** False for a deactivated account — or one that no longer exists. */
  active: boolean;
  /** Empty when not active. */
  grant: IAccessGrant;
}

export interface AccessGrants {
  /**
   * Read on every authenticated request, so cached a few seconds — and cleared
   * at once by `changed()`, which a deactivation calls.
   */
  standingOf(userId: string): Promise<IAccountStanding>;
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
  /** The account was deactivated or reactivated: forget what was loaded about it. */
  changed(): void;
  /** Refuses profiles or worksites that are not the organization's — before anything is written. */
  check(accesses: readonly IUserAccess[]): Promise<void>;
  /** A new account's accesses, chosen with its invitation, in place of its role's. */
  assign(organizationId: string, userId: string, accesses: readonly IUserAccess[]): Promise<void>;
}

/**
 * What a route names by its own id but belongs to one worksite: a task, a
 * material planned on it, a worker on it, a machine on it, a worker attached
 * to the worksite. The guard finds the worksite to check the caller's scope.
 */
export type WorksiteResource =
  | 'worksite'
  | 'worksiteTask'
  | 'purchaseOrder'
  | 'delivery'
  | 'contractItem'
  | 'taskContractItem'
  | 'taskMaterial'
  | 'taskWorker'
  | 'taskEquipment'
  | 'worksiteWorker'
  | 'file';

export const WORKSITE_LOCATOR = Symbol('WorksiteLocator');

export interface WorksiteLocator {
  /** The worksite the resource belongs to; null when there is no such resource. */
  worksiteOf(resource: WorksiteResource, id: string): Promise<string | null>;
}
