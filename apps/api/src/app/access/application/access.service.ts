import { Inject, Injectable } from '@nestjs/common';
import {
  baseProfileFor,
  carriesCompanyPrivilege,
  externalRoleGrantedByAdministratorsOnly,
  grantedByAdministratorsOnly,
  IAccessGrant,
  IAccessProfile,
  ISaveAccessProfile,
  IUserAccess,
  IUserAccesses,
  managesHseWithoutReading,
  needsWorksite,
  normalizePermissions,
  permissionsBeyondExternal,
  Permission,
  UserRole,
  ExternalRole,
} from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { AccessGrants, AccessSync, IAccountStanding, OutsideOptions, Transaction } from '@shared/auth';
import { ACCESS_REPOSITORY, AccessRepositoryPort } from '../domain/access-repository.port';
import {
  AdminProfileLockedException,
  AdministratorsOnlyException,
  BeyondExternalBoundaryException,
  CallerNoLongerActiveException,
  CompanyWideProfileException,
  HseManageNeedsReadException,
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
      return { active: cached.active, grant: cached.grant, external: cached.external, externalRole: cached.externalRole };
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
    grants: { role?: UserRole; accesses?: readonly IUserAccess[]; externalRole?: ExternalRole | null } = {},
    tx?: Transaction,
  ): Promise<void> {
    // The administrator's profile, or one that changes the company: an
    // administrator's to give.
    const privileged = grants.accesses?.length
      ? new Set(
          (await this.repository.listProfiles(tx))
            .filter((profile) => profile.isAdmin || grantedByAdministratorsOnly(profile.permissions))
            .map((profile) => profile.id),
        )
      : new Set<string>();
    // A role is given as its base profile: one that changes the company (the
    // project lead's) is an administrator's to give, like the profile itself.
    const role = grants.role ? baseProfileFor(grants.role) : null;
    const makesAdministrator =
      (role !== null && (grants.role === UserRole.ADMIN || grantedByAdministratorsOnly(role.permissions))) ||
      (grants.accesses ?? []).some((access) => privileged.has(access.profileId)) ||
      // The engineer's role: an administrator names who signs for the client.
      externalRoleGrantedByAdministratorsOnly(grants.externalRole);
    // The target as it stands: an administrator, the client's signatory or
    // the engineer is changed by an administrator only — activated,
    // deactivated or given a profile alike.
    const isAdministratorsToManage = targetId !== null && (await this.repository.isAdministratorsToManage(targetId, tx));
    if (!makesAdministrator && !isAdministratorsToManage) {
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

  async createProfile(organizationId: string, data: ISaveAccessProfile, callerId?: string): Promise<IAccessProfile> {
    if (callerId !== undefined) {
      await this.assertCallerActive(callerId);
      await this.assertMayGrantPrivileges(callerId, data.permissions);
    }
    if (managesHseWithoutReading(data.permissions)) {
      throw new HseManageNeedsReadException();
    }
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
    if (callerId !== undefined) {
      await this.assertCallerActive(callerId);
    }
    const name = data.name.trim();
    // Read, checked and written under the company's lock and the profile's
    // row: what is « added », and who holds it, are what is really there —
    // a profile being handed out meanwhile waits for this to finish.
    const saved = await this.repository.withProfileLocked(id, async (profile, tx) => {
      if (!profile) {
        throw new ResourceNotFoundException('AccessProfile', id);
      }
      if (profile.isAdmin) {
        throw new AdminProfileLockedException();
      }
      const holder = await this.repository.findProfileIdByName(name);
      if (holder && holder !== id) {
        throw new ProfileNameTakenException(name);
      }
      if (callerId !== undefined) {
        // Added or taken away alike: what only an administrator gives — the
        // company's privileges, the client's signature — only an
        // administrator takes back, from everyone holding the profile.
        const added = data.permissions.filter((permission) => !profile.permissions.includes(permission));
        const removed = profile.permissions.filter((permission) => !data.permissions.includes(permission));
        await this.assertMayGrantPrivileges(callerId, [...added, ...removed]);
        if ((await this.repository.holdsProfile(callerId, id)) && !(await this.repository.holdsAdministratorProfile(callerId))) {
          throw new OwnProfileException();
        }
      }
      // An old profile included, only renamed: it is put right when it is next saved (docs/36 §2.3).
      if (managesHseWithoutReading(data.permissions)) {
        throw new HseManageNeedsReadException();
      }
      // An outside party holds it: it stays within their boundary, or it would
      // give them what no invitation could.
      // Each in its own: a profile a laboratory holds does not take the signature.
      const wanted = normalizePermissions(data.permissions);
      if ((await this.repository.outsideRolesHolding(id, tx)).some((role) => permissionsBeyondExternal(wanted, role).length > 0)) {
        throw new BeyondExternalBoundaryException();
      }
      return this.repository.updateProfile(id, { ...data, name }, tx);
    });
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

  /**
   * For an outside account, also the boundary: named worksites only, and no
   * profile holding a permission beyond `EXTERNAL_PERMISSIONS` — the
   * administrator's included, and anything about accounts, profiles or the
   * company, none of which is on the list. Read on `tx` when given.
   */
  async check(accesses: readonly IUserAccess[], options: OutsideOptions & { tx?: Transaction } = {}): Promise<void> {
    const profiles = new Map((await this.repository.listProfiles(options.tx)).map((profile) => [profile.id, profile]));
    if (accesses.some((access) => !profiles.has(access.profileId))) {
      throw new UnknownProfileException();
    }
    if (options.external) {
      const beyond = accesses.some((access) => {
        const profile = profiles.get(access.profileId);
        return (
          access.allWorksites ||
          profile?.isAdmin === true ||
          permissionsBeyondExternal(profile?.permissions ?? [], options.externalRole ?? null).length > 0
        );
      });
      if (beyond) {
        throw new BeyondExternalBoundaryException();
      }
    }
    // What changes the company is given on every worksite, never on a list.
    if (
      accesses.some(
        (access) => !access.allWorksites && carriesCompanyPrivilege(profiles.get(access.profileId)?.permissions ?? []),
      )
    ) {
      throw new CompanyWideProfileException();
    }
    if (accesses.some((access) => needsWorksite(profiles.get(access.profileId)?.permissions ?? [], access))) {
      throw new AccessWithoutWorksiteException();
    }
    const worksites = [...new Set(accesses.flatMap((access) => (access.allWorksites ? [] : access.worksiteIds)))];
    const known = new Set(await this.repository.findWorksiteIds(worksites, options.tx));
    if (worksites.some((id) => !known.has(id))) {
      throw new UnknownWorksiteException();
    }
  }

  /**
   * Checks again — `check` is cheap, and a caller that forgot it must not write
   * an unknown profile. The invitation calls `check` first anyway, so that a
   * refusal comes before the account exists.
   */
  async assign(
    organizationId: string,
    userId: string,
    accesses: readonly IUserAccess[],
    options: OutsideOptions & { invitedById?: string } = {},
  ): Promise<void> {
    const { invitedById, ...outsideOptions } = options;
    // Under the company's lock, as every other change of who holds what: a
    // profile widened meanwhile waits, or is read as it now is — and who may
    // give it is asked again on that reading, not on the invitation's.
    await this.keepingAnAdministrator(organizationId, async (tx) => {
      await this.check(accesses, { ...outsideOptions, tx });
      if (invitedById) {
        await this.assertMayManage(invitedById, null, { accesses, externalRole: outsideOptions.externalRole ?? null }, tx);
      }
      await this.repository.replaceUserAccesses(organizationId, userId, mergeAccesses(accesses), tx);
    });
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
    // Checked under the lock, on its transaction — as the worksite's team is.
    await this.keepingAnAdministrator(caller.organizationId, async (tx) => {
      await this.check(merged, { tx, ...outside(await this.repository.outsideParty(userId)) });
      await this.assertMayManage(caller.id, userId, { accesses: merged }, tx);
      await this.repository.replaceUserAccesses(caller.organizationId, userId, merged, tx);
    });
  }

  /**
   * A worksite's team. Read, checked and written under the administrators'
   * lock, on its transaction — nothing decided on a reading that may be stale —
   * and only this worksite's rows are written: the route never touches another
   * worksite, nor anything else of a person's accesses.
   */
  async setWorksiteMembers(
    caller: { id: string; organizationId: string },
    worksiteId: string,
    members: readonly { userId: string; profileId: string }[],
  ): Promise<void> {
    await this.assertCallerActive(caller.id);
    const key = (member: { userId: string; profileId: string }) => `${member.userId}:${member.profileId}`;
    await this.keepingAnAdministrator(caller.organizationId, async (tx) => {
      const before = await this.repository.worksiteMembers(worksiteId, tx);
      const was = new Set(before.map(key));
      const will = new Set(members.map(key));
      const remove = before.filter((member) => !will.has(key(member)));
      const add = members.filter((member) => !was.has(key(member)));

      for (const member of [...remove, ...add]) {
        // As for one person's accesses: never one's own line, and the
        // administrator's profile — given or taken, or anything of an
        // administrator's — by an administrator only.
        if (member.userId === caller.id) {
          throw new OwnAccessException();
        }
        await this.assertMayManage(
          caller.id,
          member.userId,
          { accesses: [{ profileId: member.profileId, allWorksites: false, worksiteIds: [worksiteId] }] },
          tx,
        );
      }
      for (const member of add) {
        // An outside party stays within its boundary here too.
        await this.check([{ profileId: member.profileId, allWorksites: false, worksiteIds: [worksiteId] }], {
          tx,
          ...outside(await this.repository.outsideParty(member.userId)),
        });
      }
      if (remove.length > 0 || add.length > 0) {
        await this.repository.applyWorksiteMembers(caller.organizationId, worksiteId, { remove, add }, tx);
      }
    });
  }

  /**
   * A permission that changes the company — put in a profile, it reaches
   * whoever holds it — is an administrator's to add; so is the client's
   * signature (`ADMINISTRATOR_GRANTS`).
   */
  private async assertMayGrantPrivileges(callerId: string, permissions: readonly Permission[]): Promise<void> {
    if (grantedByAdministratorsOnly(permissions) && !(await this.repository.holdsAdministratorProfile(callerId))) {
      throw new AdministratorsOnlyException();
    }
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

/** An account as `check` reads it: staff, or an outside party in its role. */
function outside(party: { role: ExternalRole | null } | null): OutsideOptions {
  return party ? { external: true, externalRole: party.role } : { external: false };
}
