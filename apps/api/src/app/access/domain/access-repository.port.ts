import type {
  IAccessGrant,
  IAccessProfile,
  ISaveAccessProfile,
  IUserAccess,
  IUserAccesses,
  UserRole,
} from '@chantia/shared';

import type { Transaction } from '@shared/auth';

export const ACCESS_REPOSITORY = Symbol('AccessRepository');

/** No tenant in any read: the Prisma layer scopes them (docs/09). */
export interface AccessRepositoryPort {
  /** Whether the account is active, and its grant — empty when it is not. */
  loadStanding(userId: string): Promise<{ active: boolean; grant: IAccessGrant; external: boolean }>;
  listProfiles(): Promise<IAccessProfile[]>;
  findProfile(id: string): Promise<IAccessProfile | null>;
  /** The id of the profile with that name, if any. */
  findProfileIdByName(name: string): Promise<string | null>;
  createProfile(organizationId: string, data: ISaveAccessProfile): Promise<IAccessProfile>;
  updateProfile(id: string, data: ISaveAccessProfile): Promise<IAccessProfile>;
  deleteProfile(id: string): Promise<void>;
  listUserAccesses(): Promise<IUserAccesses[]>;
  /** The ids, among these, of the organization's profiles. */
  findProfileIds(ids: string[]): Promise<string[]>;
  /** The ids, among these, of the organization's live worksites. */
  findWorksiteIds(ids: string[]): Promise<string[]>;
  isActiveUser(userId: string): Promise<boolean>;
  /** The active accounts holding the administrator's profile. */
  /** An outside party's account (docs/02 §3.17). */
  isExternal(userId: string): Promise<boolean>;
  holdsProfile(userId: string, profileId: string): Promise<boolean>;
  /** Held by at least one outside party's account. */
  heldByOutsideParty(profileId: string): Promise<boolean>;
  /**
   * Holds the administrator's profile, active or not — on purpose: a
   * deactivated administrator is still one to manage (reactivate, delete), and
   * only an administrator does that. Counting who *can act* as one is
   * `underAdministratorsLock`'s, which asks for active accounts with a password.
   */
  holdsAdministratorProfile(userId: string, tx?: Transaction): Promise<boolean>;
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
