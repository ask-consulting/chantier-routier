import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { UserKind, UserRole } from '@chantia/shared';
import { ACCESS_SYNC, AccessSync } from '@shared/auth';
import { WORKER_LOOKUP, WorkerLookup } from '@shared/workers/worker-lookup.port';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { User } from '../../domain/entities/user.entity';
import {
  REFRESH_TOKEN_REPOSITORY_PORT,
  RefreshTokenRepositoryPort,
} from '../../domain/ports/refresh-token-repository.port';
import {
  USER_REPOSITORY_PORT,
  UserRepositoryPort,
} from '../../domain/ports/user-repository.port';
import {
  ExternalAccountFieldException,
  RoleWithoutProfileException,
  SelfTargetedActionException,
  UnknownWorkerException,
} from '../../domain/exceptions/identity.exceptions';
import { UpdateUserCommand } from './update-user.command';

@CommandHandler(UpdateUserCommand)
export class UpdateUserHandler implements ICommandHandler<UpdateUserCommand> {
  constructor(
    @Inject(USER_REPOSITORY_PORT)
    private readonly users: UserRepositoryPort,
    @Inject(REFRESH_TOKEN_REPOSITORY_PORT)
    private readonly refreshTokens: RefreshTokenRepositoryPort,
    @Inject(ACCESS_SYNC) private readonly access: AccessSync,
    @Inject(WORKER_LOOKUP) private readonly workers: WorkerLookup,
  ) {}

  async execute(command: UpdateUserCommand): Promise<User> {
    const { userId, actorId } = command;
    // Not a field of the account: what the change was made on.
    const { expectedUpdatedAt, ...data } = command.data;

    // Tenant-scoped by the Prisma layer, so an account of another organization
    // is reported as missing rather than forbidden — "403" would confirm that
    // the id exists somewhere.
    const user = await this.users.findById(userId);
    if (!user) {
      throw new ResourceNotFoundException('User', userId);
    }

    const isDeactivated = data.active === false;
    /** Any self-inflicted role change, in either direction. Resending the same role is a no-op. */
    const changesOwnRole = data.role !== undefined && data.role !== user.role;

    // Nobody edits their own role, not even upwards. Phrasing this as "cannot
    // demote yourself" would only hold while `USER_MANAGE` belongs to admins
    // alone: granting it to another role would silently turn this route into
    // self-promotion. The rule must not depend on the permission matrix.
    if (userId === actorId && (isDeactivated || changesOwnRole)) {
      throw new SelfTargetedActionException(
        isDeactivated ? 'deactivate' : 'change the role of',
      );
    }

    if (user.kind === UserKind.EXTERNAL && data.role !== undefined && data.role !== user.role) {
      throw new ExternalAccountFieldException('role');
    }
    if (user.kind === UserKind.EXTERNAL && data.workerId) {
      throw new ExternalAccountFieldException('workerId');
    }
    if (data.workerId && !(await this.workers.isCompanyWorker(data.workerId))) {
      throw new UnknownWorkerException();
    }

    // Only an administrator manages an administrator, or makes one — checked
    // now, and again under the lock when the role or the activation changes.
    await this.access.assertMayManage(actorId, userId, { role: data.role });
    // Moved to `worker`, an account would keep nothing: it has no base profile.
    if (data.role === UserRole.WORKER && data.role !== user.role) {
      throw new RoleWithoutProfileException('role');
    }

    // Changed by someone else since it was read for this change: refused —
    // but only after every right is checked, so that a caller without the
    // right learns nothing of the account's version (a 403, never a 409).
    // The write is guarded too, under the lock (the repository).
    const expected = expectedUpdatedAt === undefined ? undefined : new Date(expectedUpdatedAt);
    if (expected && user.updatedAt?.getTime() !== expected.getTime()) {
      throw new StaleEditException('account');
    }

    // Only what was asked is written. Leaving the company without an active
    // administrator is refused there: counted under the lock that writes.
    // The same rules again, on the account as it is under the lock — not as it
    // was read above: an administrator may have changed it in between, and
    // resending one's own former role or `active: true` must not undo that.
    const updated = await this.users.change(userId, { ...data, expectedUpdatedAt: expected }, async (current, tx) => {
      const ownRole = data.role !== undefined && data.role !== current.role;
      const ownActivation = data.active !== undefined && data.active !== current.active;
      if (userId === actorId && (ownRole || ownActivation)) {
        throw new SelfTargetedActionException(ownActivation ? 'change the activation of' : 'change the role of');
      }
      await this.access.assertMayManage(actorId, userId, { role: data.role }, tx);
      // Moved to `worker` as the account stands now: another administrator may
      // have moved it off `worker` since it was read, and its accesses would go.
      if (data.role === UserRole.WORKER && current.role !== UserRole.WORKER) {
        throw new RoleWithoutProfileException('role');
      }
    });

    // Off: the next request answers 401 — every request reads the account's
    // standing — and no refresh token brings a session back. Back on: the
    // accesses it kept apply at once. Either way, not in half a minute.
    if (isDeactivated) {
      await this.refreshTokens.revokeAllForUser(userId);
    }
    if (data.active !== undefined && data.active !== user.active) {
      this.access.changed();
    }

    return updated;
  }
}
