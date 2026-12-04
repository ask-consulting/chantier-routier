import { Inject, Injectable } from '@nestjs/common';
import {
  IAccessGrant,
  IAccessProfile,
  ISaveAccessProfile,
  IUserAccess,
  IUserAccesses,
  needsWorksite,
  UserRole,
} from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { AccessGrants, AccessSync, IAccountStanding, Transaction } from '@shared/auth';
import { ACCESS_REPOSITORY, AccessRepositoryPort } from '../domain/access-repository.port';
import {
  AdminProfileLockedException,
  AdministratorsOnlyException,
  CallerNoLongerActiveException,
  LastAdministratorException,
  OwnAccessException,
  OwnProfileException,
  ProfileInUseException,
  ProfileNameTakenException,
  UnknownProfileException,
  AccessWithoutWorksiteException,
  UnknownWorksiteException,
} from '../domain/access.exceptions';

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
  private readonly cache = new Map<string, IAccountStanding & { until: number }>();
  /**
   * Bumped by every `changed()`. A read started before a change and finished
   * after it must not put back what the change replaced: it is not cached if
   * the generation moved meanwhile.
   */
  private generation = 0;

  constructor(@Inject(ACCESS_REPOSITORY) private readonly repository: AccessRepositoryPort) {}

  async standingOf(userId: string): Promise<IAccountStanding> {
    const cached = this.cache.get(userId);
    if (cached && cached.until > Date.now()) {
      return { active: cached.active, grant: cached.grant };
    }
    const generation = this.generation;
    const standing = await this.repository.loadStanding(userId);
    if (generation === this.generation) {
      this.cache.set(userId, { ...standing, until: Date.now() + TTL_MS });
    }
    return standing;
  }

  async grantFor(userId: string): Promise<IAccessGrant> {
    return (await this.standingOf(userId)).grant;
  }

  /** After any change to who may do what. */
  changed(): void {
    this.generation += 1;
    this.cache.clear();
  }

  /**
   * The cache is cleared once the transaction is committed — before, a request
   * arriving in between would read and keep the state being replaced.
   */
  async keepingAnAdministrator<T>(organizationId: string, write: (tx: Transaction) => Promise<T>): Promise<T> {
    try {
      // Checked inside the transaction: thrown there, it rolls the write back.
      return await this.repository.underAdministratorsLock(organizationId, write, (before, after) => {
        if (before > 0 && after === 0) {
          throw new LastAdministratorException();
        }
      });
    } finally {
      this.changed();
    }
  }

  async assertMayManage(
    actorId: string,
    targetId: string | null,
    grants: { role?: UserRole; accesses?: readonly IUserAccess[] } = {},
    tx?: Transaction,
  ): Promise<void> {
    const adminProfiles = grants.accesses?.length
      ? new Set((await this.repository.listProfiles()).filter((profile) => profile.isAdmin).map((profile) => profile.id))
      : new Set<string>();
    const makesAdministrator =
      grants.role === UserRole.ADMIN || (grants.accesses ?? []).some((access) => adminProfiles.has(access.profileId));
    const isAdministrator = targetId !== null && (await this.repository.holdsAdministratorProfile(targetId, tx));
    if (!makesAdministrator && !isAdministrator) {
      return;
    }
    if (!(await this.repository.holdsAdministratorProfile(actorId, tx))) {
      throw new AdministratorsOnlyException();
    }
  }

  listProfiles(): Promise<IAccessProfile[]> {
    return this.repository.listProfiles();
  }

  async getProfile(id: string): Promise<IAccessProfile> {
    const profile = await this.repository.findProfile(id);
    if (!profile) {
      throw new ResourceNotFoundException('AccessProfile', id);
    }
    return profile;
  }

  async createProfile(organizationId: string, data: ISaveAccessProfile): Promise<IAccessProfile> {
    const name = data.name.trim();
    if (await this.repository.findProfileIdByName(name)) {
      throw new ProfileNameTakenException(name);
    }
    return this.repository.createProfile(organizationId, { ...data, name });
  }

  /**
   * Nobody but an administrator changes a profile they hold themselves: that
   * would be giving oneself what one likes — as changing one's own accesses is
   * refused (`OwnAccessException`).
   */
  async updateProfile(id: string, data: ISaveAccessProfile, callerId?: string): Promise<IAccessProfile> {
    const profile = await this.getProfile(id);
    if (profile.isAdmin) {
      throw new AdminProfileLockedException();
    }
    if (callerId !== undefined) {
      await this.assertCallerActive(callerId);
    }
    if (
      callerId !== undefined &&
      (await this.repository.holdsProfile(callerId, id)) &&
      !(await this.repository.holdsAdministratorProfile(callerId))
    ) {
      throw new OwnProfileException();
    }
    const name = data.name.trim();
    const holder = await this.repository.findProfileIdByName(name);
    if (holder && holder !== id) {
      throw new ProfileNameTakenException(name);
    }
    const saved = await this.repository.updateProfile(id, { ...data, name });
    // Everybody holding it changes rights now, not in half a minute.
    this.changed();
    return saved;
  }

  async deleteProfile(id: string): Promise<void> {
    const profile = await this.getProfile(id);
    if (profile.isAdmin) {
      throw new AdminProfileLockedException();
    }
    if (profile.userCount > 0) {
      throw new ProfileInUseException(profile.userCount);
    }
    await this.repository.deleteProfile(id);
  }

  async check(accesses: readonly IUserAccess[]): Promise<void> {
    const profiles = new Map((await this.repository.listProfiles()).map((profile) => [profile.id, profile]));
    if (accesses.some((access) => !profiles.has(access.profileId))) {
      throw new UnknownProfileException();
    }
    if (accesses.some((access) => needsWorksite(profiles.get(access.profileId)?.permissions ?? [], access))) {
      throw new AccessWithoutWorksiteException();
    }
    const worksites = [...new Set(accesses.flatMap((access) => (access.allWorksites ? [] : access.worksiteIds)))];
    if ((await this.repository.findWorksiteIds(worksites)).length !== worksites.length) {
      throw new UnknownWorksiteException();
    }
  }

  /**
   * Checks again — `check` is cheap, and a caller that forgot it must not write
   * an unknown profile. The invitation calls `check` first anyway, so that a
   * refusal comes before the account exists.
   */
  async assign(organizationId: string, userId: string, accesses: readonly IUserAccess[]): Promise<void> {
    await this.check(accesses);
    await this.repository.replaceUserAccesses(organizationId, userId, mergeAccesses(accesses));
    this.changed();
  }

  listUserAccesses(): Promise<IUserAccesses[]> {
    return this.repository.listUserAccesses();
  }

  /**
   * Sets what one person may do, and where: the list replaces theirs. One
   * access per profile and scope — two of the same are merged. Nobody changes
   * their own, and the company is never left without an administrator.
   */
  async setUserAccesses(
    caller: { id: string; organizationId: string },
    userId: string,
    accesses: IUserAccess[],
  ): Promise<void> {
    if (caller.id === userId) {
      throw new OwnAccessException();
    }
    await this.assertCallerActive(caller.id);
    if (!(await this.repository.isActiveUser(userId))) {
      throw new ResourceNotFoundException('User', userId);
    }
    const merged = mergeAccesses(accesses);
    await this.check(merged);
    await this.assertMayManage(caller.id, userId, { accesses: merged });
    await this.keepingAnAdministrator(caller.organizationId, (tx) =>
      this.repository.replaceUserAccesses(caller.organizationId, userId, merged, tx),
    );
  }

  /**
   * A worksite's team, written as each person's accesses: the worksite taken
   * out of every access that named it, then put back on each member's
   * profile. An access left on no worksite and good for nothing without one
   * goes; one about the company stays. Everything is checked before anything
   * is written, and written in one transaction under the administrators' lock.
   */
  async setWorksiteMembers(
    caller: { id: string; organizationId: string },
    worksiteId: string,
    members: readonly { userId: string; profileId: string }[],
  ): Promise<void> {
    await this.assertCallerActive(caller.id);
    const permissionsOf = new Map(
      (await this.repository.listProfiles()).map((profile) => [profile.id, profile.permissions]),
    );
    const current = new Map((await this.repository.listUserAccesses()).map((entry) => [entry.userId, entry.accesses]));
    const memberOf = new Map(members.map((member) => [member.userId, member.profileId]));

    const changes: { userId: string; accesses: IUserAccess[] }[] = [];
    for (const userId of new Set([...current.keys(), ...memberOf.keys()])) {
      const before = current.get(userId) ?? [];
      const elsewhere = before
        .map((access) =>
          access.allWorksites ? access : { ...access, worksiteIds: access.worksiteIds.filter((id) => id !== worksiteId) },
        )
        .filter((access) => !needsWorksite(permissionsOf.get(access.profileId) ?? [], access));
      const profileId = memberOf.get(userId);
      const after = mergeAccesses(
        profileId ? [...elsewhere, { profileId, allWorksites: false, worksiteIds: [worksiteId] }] : elsewhere,
      );
      if (!sameAccesses(mergeAccesses(before), after)) {
        changes.push({ userId, accesses: after });
      }
    }

    for (const change of changes) {
      // As for one person's accesses: never one's own, each checked, and the
      // administrator's profile given or taken by an administrator only.
      if (change.userId === caller.id) {
        throw new OwnAccessException();
      }
      await this.check(change.accesses);
      await this.assertMayManage(caller.id, change.userId, { accesses: change.accesses });
    }
    if (changes.length === 0) {
      return;
    }
    await this.keepingAnAdministrator(caller.organizationId, async (tx) => {
      for (const change of changes) {
        await this.repository.replaceUserAccesses(caller.organizationId, change.userId, change.accesses, tx);
      }
    });
  }

  /** Read from the database, never from the cache. */
  private async assertCallerActive(callerId: string): Promise<void> {
    if (!(await this.repository.isActiveUser(callerId))) {
      throw new CallerNoLongerActiveException();
    }
  }

  /** Inside `tx`, the cache is cleared by `keepingAnAdministrator`, once committed. */
  async fromRole(user: { id: string; organizationId: string; role: UserRole }, tx?: Transaction): Promise<void> {
    await this.repository.syncFromRole(user, tx);
    if (!tx) {
      this.changed();
    }
  }

  async forget(userId: string, tx?: Transaction): Promise<void> {
    await this.repository.forget(userId, tx);
    if (!tx) {
      this.changed();
    }
  }
}

/** One access per profile and scope: worksites of two « on a list » accesses join. */
export function mergeAccesses(accesses: readonly IUserAccess[]): IUserAccess[] {
  const byKey = new Map<string, IUserAccess>();
  for (const access of accesses) {
    const key = `${access.profileId}:${access.allWorksites}`;
    const known = byKey.get(key);
    const worksiteIds = access.allWorksites ? [] : access.worksiteIds;
    byKey.set(key, {
      profileId: access.profileId,
      allWorksites: access.allWorksites,
      worksiteIds: [...new Set([...(known?.worksiteIds ?? []), ...worksiteIds])],
    });
  }
  return [...byKey.values()];
}

/** The same accesses, whatever their order. */
function sameAccesses(a: readonly IUserAccess[], b: readonly IUserAccess[]): boolean {
  const key = (accesses: readonly IUserAccess[]) =>
    accesses
      .map((access) => `${access.profileId}:${access.allWorksites}:${[...access.worksiteIds].sort().join(',')}`)
      .sort()
      .join('|');
  return key(a) === key(b);
}
