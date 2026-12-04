import type {
  IAccessGrant,
  IAccessProfile,
  ISaveAccessProfile,
  IUserAccess,
  IUserAccesses,
  UserRole,
} from '@chantia/shared';

import type { TenantTransaction } from '@shared/prisma/tenant-prisma.client';

export const ACCESS_REPOSITORY = Symbol('AccessRepository');

/** No tenant in any read: the Prisma layer scopes them (docs/09). */
export interface AccessRepositoryPort {
  /** Whether the account is active, and its grant — empty when it is not. */
  loadStanding(userId: string): Promise<{ active: boolean; grant: IAccessGrant }>;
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
  /** Holds the administrator's profile, active or not. */
  holdsAdministratorProfile(userId: string): Promise<boolean>;
  replaceUserAccesses(
    organizationId: string,
    userId: string,
    accesses: IUserAccess[],
    tx?: TenantTransaction,
  ): Promise<void>;
  syncFromRole(user: { id: string; organizationId: string; role: UserRole }, tx?: TenantTransaction): Promise<void>;
  forget(userId: string, tx?: TenantTransaction): Promise<void>;
  /** `write` in one transaction, the company's administrators locked; their number before and after it. */
  underAdministratorsLock<T>(
    organizationId: string,
    write: (tx: TenantTransaction) => Promise<T>,
  ): Promise<{ result: T; before: number; after: number }>;
}
