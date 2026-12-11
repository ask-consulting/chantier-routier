import type { ExternalRole, IAccessGrant, IUserAccess, UserRole } from '@chantia/shared';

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
  /** An outside party (docs/02 §3.17): its grant is already cut to its role's boundary. */
  external: boolean;
  /** Which outside party: the engineer alone signs statements. Null for staff. */
  externalRole: ExternalRole | null;
}

/** An outside party's boundary depends on its role; staff have none. */
export interface OutsideOptions {
  external?: boolean;
  /** Read with `external`: no role named, the strictest boundary. */
  externalRole?: ExternalRole | null;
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
  /**
   * Sets who works on a worksite, and with which profile — by changing each
   * person's accesses through the one path that writes them, with its rules:
   * nobody changes their own, every access is checked, only an administrator
   * gives or takes the administrator's profile, and the company keeps one.
   */
  setWorksiteMembers(
    caller: { id: string; organizationId: string },
    worksiteId: string,
    members: readonly { userId: string; profileId: string }[],
  ): Promise<void>;
}

/**
 * A transaction in progress, opaque above infrastructure: a repository opens
 * it — with Prisma — and the repositories it is handed to write in it. Nothing
 * in between looks inside.
 */
export interface Transaction {
  readonly __transaction: unique symbol;
}

/**
 * How identity keeps an account's accesses in step with its role, while the
 * role is still how an account is created: an invitation names one.
 */
export const ACCESS_SYNC = Symbol('AccessSync');

export interface AccessSync {
  /**
   * Gives the account its role's base profile — keeping the worksites it
   * already had. Inside `tx` when given: part of a write under
   * `keepingAnAdministrator`.
   */
  fromRole(user: { id: string; organizationId: string; role: UserRole }, tx?: Transaction): Promise<void>;
  /** The account is gone: so are its accesses. */
  forget(userId: string, tx?: Transaction): Promise<void>;
  /**
   * Runs `write` — anything that may take an administrator away: deactivating,
   * deleting, changing a role or someone's accesses — in one transaction, with
   * the company's administrators locked, and refuses it (`LastAdministrator`,
   * rolled back) if the company had an active administrator and has none after.
   * An administrator is an active account holding the administrator's profile:
   * the role is not asked.
   */
  keepingAnAdministrator<T>(organizationId: string, write: (tx: Transaction) => Promise<T>): Promise<T>;
  /**
   * Only an administrator manages an administrator — deactivates, reactivates,
   * deletes, changes one, resends or cancels their invitation — or makes
   * somebody one, by role or by profile, an invitation included. `user:manage`
   * held through another profile manages the other accounts.
   * @param targetId null for an account not created yet.
   * @throws when `actorId` holds no administrator's profile and the target does, or would.
   */
  assertMayManage(
    actorId: string,
    targetId: string | null,
    /** `externalRole`: an outside role that opens more than the common boundary is an administrator's to give. */
    grants?: { role?: UserRole; accesses?: readonly IUserAccess[]; externalRole?: ExternalRole | null },
    /** Read inside this transaction — under the lock — when given. */
    tx?: Transaction,
  ): Promise<void>;
  /** The account was deactivated or reactivated: forget what was loaded about it. */
  changed(): void;
  /** Refuses profiles or worksites that are not the organization's — before anything is written. */
  check(accesses: readonly IUserAccess[], options?: OutsideOptions): Promise<void>;
  /**
   * A new account's accesses, chosen with its invitation, in place of its
   * role's. `invitedById`: who may give them is asked again under the lock —
   * a profile widened since the invitation's first check is read as it now is.
   */
  assign(
    organizationId: string,
    userId: string,
    accesses: readonly IUserAccess[],
    options?: OutsideOptions & { invitedById?: string },
  ): Promise<void>;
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
  | 'expense'
  | 'journalEntry'
  | 'contractItem'
  | 'taskContractItem'
  | 'quantityEntry'
  | 'measurementStatement'
  | 'taskMaterial'
  | 'taskWorker'
  | 'taskEquipment'
  | 'worksiteWorker'
  | 'materialConsumption'
  | 'subcontract'
  | 'file';

export const WORKSITE_LOCATOR = Symbol('WorksiteLocator');

export interface WorksiteLocator {
  /** The worksite the resource belongs to; null when there is no such resource. */
  worksiteOf(resource: WorksiteResource, id: string): Promise<string | null>;
}
