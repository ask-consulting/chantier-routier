import type {
  ExternalRole,
  IAccessProfile,
  ISaveAccessProfile,
  IUserAccess,
  IUserAccesses,
  UserRole,
} from '@chantia/shared';

import type { IAccountStanding, Transaction } from '@shared/auth';

export const ACCESS_REPOSITORY = Symbol('AccessRepository');

/** No tenant in any read: the Prisma layer scopes them (docs/09). */
export interface AccessRepositoryPort {
  /** Whether the account is active, and its grant — empty when it is not. */
  loadStanding(userId: string): Promise<IAccountStanding>;
  listProfiles(tx?: Transaction): Promise<IAccessProfile[]>;
  findProfile(id: string): Promise<IAccessProfile | null>;
  /** `work` on the profile as it is once its row is locked; null when unknown. */
  withProfileLocked<T>(id: string, work: (profile: IAccessProfile | null, tx: Transaction) => Promise<T>): Promise<T>;
  /** The id of the profile with that name, if any. */
  findProfileIdByName(name: string): Promise<string | null>;
  createProfile(organizationId: string, data: ISaveAccessProfile): Promise<IAccessProfile>;
  updateProfile(id: string, data: ISaveAccessProfile, tx?: Transaction): Promise<IAccessProfile>;
  deleteProfile(id: string): Promise<void>;
  listUserAccesses(): Promise<IUserAccesses[]>;
  /** The ids, among these, of the organization's profiles. */
  findProfileIds(ids: string[]): Promise<string[]>;
  /** The ids, among these, of the organization's live worksites. */
  findWorksiteIds(ids: string[], tx?: Transaction): Promise<string[]>;
  isActiveUser(userId: string): Promise<boolean>;
  /** The active accounts holding the administrator's profile. */
  /** An outside party's account (docs/02 §3.17), and its role; null for staff. */
  outsideParty(userId: string): Promise<{ role: ExternalRole | null } | null>;
  holdsProfile(userId: string, profileId: string): Promise<boolean>;
  /** Held by at least one outside party's account. */
  /** Read on `tx` when given: under the locks of a profile's change. */
  /** The roles of the outside parties holding it — one entry per party, none when only staff do. */
  outsideRolesHolding(profileId: string, tx?: Transaction): Promise<(ExternalRole | null)[]>;
  /**
   * Holds the administrator's profile, active or not — on purpose: a
   * deactivated administrator is still one to manage (reactivate, delete), and
   * only an administrator does that. Counting who *can act* as one is
   * `underAdministratorsLock`'s, which asks for active accounts with a password.
   */
  holdsAdministratorProfile(userId: string, tx?: Transaction): Promise<boolean>;
  /**
   * Whether only an administrator may change this account — activate it,
   * deactivate it, give it a profile: an administrator's account, one holding
   * a profile with an administrator's grant (the client's signature), or an
   * outside party whose role opens more than the common boundary (the
   * engineer). An account manager would otherwise bring back, or keep, what
   * an administrator chose to give or to take away.
   */
  isAdministratorsToManage(userId: string, tx?: Transaction): Promise<boolean>;
  /** Who is on this worksite through an access limited to a list, with which profile — read on `tx`. */
  worksiteMembers(worksiteId: string, tx: Transaction): Promise<{ userId: string; profileId: string }[]>;
  /**
   * Writes this worksite's rows only: takes it out of the accesses listed,
   * puts it on the profiles listed (making the access if the person has none).
   * No other worksite's row is touched.
   */
  applyWorksiteMembers(
    organizationId: string,
    worksiteId: string,
    changes: {
      remove: readonly { userId: string; profileId: string }[];
      add: readonly { userId: string; profileId: string }[];
    },
    tx: Transaction,
  ): Promise<void>;
  replaceUserAccesses(
    organizationId: string,
    userId: string,
    accesses: IUserAccess[],
    tx?: Transaction,
  ): Promise<void>;
  syncFromRole(user: { id: string; organizationId: string; role: UserRole }, tx?: Transaction): Promise<void>;
  forget(userId: string, tx?: Transaction): Promise<void>;
  /**
   * `write` in one transaction, the company's administrators locked; `verify`
   * then sees how many were active before and after it, and rolls everything
   * back by throwing.
   */
  underAdministratorsLock<T>(
    organizationId: string,
    write: (tx: Transaction) => Promise<T>,
    verify: (before: number, after: number) => void,
  ): Promise<T>;
}
