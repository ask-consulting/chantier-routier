import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { ACCESS_SYNC, AccessSync } from '@shared/auth';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  USER_REPOSITORY_PORT,
  UserRepositoryPort,
} from '../../domain/ports/user-repository.port';
import { SelfTargetedActionException } from '../../domain/exceptions/identity.exceptions';
import { DeleteUserCommand } from './delete-user.command';

/**
 * Hard delete. Refresh tokens go with it through the foreign key cascade, so
 * the account's live sessions die with the row.
 *
 * Deactivating (`active: false`) is the reversible alternative, and the right
 * one when the person's field data must keep an author.
 */
@CommandHandler(DeleteUserCommand)
export class DeleteUserHandler implements ICommandHandler<DeleteUserCommand> {
  constructor(
    @Inject(USER_REPOSITORY_PORT)
    private readonly users: UserRepositoryPort,
    @Inject(ACCESS_SYNC) private readonly access: AccessSync,
  ) {}

  async execute(command: DeleteUserCommand): Promise<void> {
    const { userId, actorId } = command;

    if (userId === actorId) {
      throw new SelfTargetedActionException('delete');
    }

    // Tenant-scoped by the Prisma layer — another organization's account is
    // simply not found.
    const user = await this.users.findById(userId);
    if (!user) {
      throw new ResourceNotFoundException('User', userId);
    }

    await this.access.assertMayManage(actorId, userId, false);
    // Refused by the delete itself if it would leave no active administrator.
    await this.users.delete(userId);
  }
}
