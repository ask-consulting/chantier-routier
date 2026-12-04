import type { IAccessGrant, IAccessProfile, UserRole } from '@chantia/shared';

export const ACCESS_REPOSITORY = Symbol('AccessRepository');

export interface AccessRepositoryPort {
  loadGrant(userId: string): Promise<IAccessGrant>;
  listProfiles(): Promise<IAccessProfile[]>;
  syncFromRole(user: { id: string; organizationId: string; role: UserRole }): Promise<void>;
  forget(userId: string): Promise<void>;
}
