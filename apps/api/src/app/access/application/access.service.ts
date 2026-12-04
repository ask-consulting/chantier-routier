import { Inject, Injectable } from '@nestjs/common';
import { IAccessGrant, IAccessProfile, UserRole } from '@chantia/shared';
import { AccessGrants, AccessSync } from '@shared/auth';
import { ACCESS_REPOSITORY, AccessRepositoryPort } from '../domain/access-repository.port';

/** Long enough to spare the database on a burst of requests, short enough to forget. */
const TTL_MS = 30_000;

/**
 * What each person may do — read on every request by the permissions guard,
 * so kept a few seconds in memory. Any change to accesses or profiles made
 * through this API clears it at once; the delay only matters to a change made
 * elsewhere (a migration, another instance).
 */
@Injectable()
export class AccessService implements AccessGrants, AccessSync {
  private readonly cache = new Map<string, { grant: IAccessGrant; until: number }>();

  constructor(@Inject(ACCESS_REPOSITORY) private readonly repository: AccessRepositoryPort) {}

  async grantFor(userId: string): Promise<IAccessGrant> {
    const cached = this.cache.get(userId);
    if (cached && cached.until > Date.now()) {
      return cached.grant;
    }
    const grant = await this.repository.loadGrant(userId);
    this.cache.set(userId, { grant, until: Date.now() + TTL_MS });
    return grant;
  }

  /** After any change to who may do what. */
  changed(): void {
    this.cache.clear();
  }

  listProfiles(): Promise<IAccessProfile[]> {
    return this.repository.listProfiles();
  }

  async fromRole(user: { id: string; organizationId: string; role: UserRole }): Promise<void> {
    await this.repository.syncFromRole(user);
    this.changed();
  }

  async forget(userId: string): Promise<void> {
    await this.repository.forget(userId);
    this.changed();
  }
}
