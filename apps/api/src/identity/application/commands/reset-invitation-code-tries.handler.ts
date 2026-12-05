import { HttpException, HttpStatus, Inject, Logger } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { UserRole } from '@chantia/shared';
import { ACCESS_SYNC, AccessSync } from '@shared/auth';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { InvitationNotPendingException } from '../../domain/exceptions/identity.exceptions';
import { INVITATION_REPOSITORY_PORT, InvitationRepositoryPort } from '../../domain/ports/invitation-repository.port';
import { USER_REPOSITORY_PORT, UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { INVITATION_CODE, InvitationCodes } from '../services/invitation-code.service';
import { ResetInvitationCodeTriesCommand } from './reset-invitation-code-tries.command';

/**
 * An administrator clears the wrong codes of an address their company invited (#126) — the way
 * out of « too many tries » that is not deleting and inviting again. Pending
 * invitations only; once a day per address and company. Logged by invitation
 * and administrator, never the address.
 */
@CommandHandler(ResetInvitationCodeTriesCommand)
export class ResetInvitationCodeTriesHandler implements ICommandHandler<ResetInvitationCodeTriesCommand> {
  private readonly logger = new Logger(ResetInvitationCodeTriesHandler.name);

  constructor(
    @Inject(INVITATION_REPOSITORY_PORT) private readonly invitations: InvitationRepositoryPort,
    @Inject(USER_REPOSITORY_PORT) private readonly users: UserRepositoryPort,
    @Inject(ACCESS_SYNC) private readonly access: AccessSync,
    private readonly codes: InvitationCodes,
  ) {}

  async execute({ invitationId, organizationId, requestedById }: ResetInvitationCodeTriesCommand): Promise<void> {
    const invitation = await this.invitations.findById(invitationId);
    const user = invitation ? await this.users.findById(invitation.userId) : null;
    // Another company's invitation reads as missing, never as forbidden.
    if (!invitation || !user || user.organizationId !== organizationId) {
      throw new ResourceNotFoundException('Invitation', invitationId);
    }
    // Administrators only: asked as « may this caller make an administrator ».
    await this.access.assertMayManage(requestedById, null, { role: UserRole.ADMIN });

    const at = new Date();
    // Only while it can still be accepted: a cleared count on a closed
    // invitation would serve nobody.
    if (!invitation.isUsable(at)) {
      throw new InvitationNotPendingException(invitation.isAccepted() ? 'already accepted' : 'expired');
    }
    // The invited account's company, as the count was kept under — not the caller's.
    const address = { organizationId: user.organizationId, key: this.codes.addressKey(user.email) };
    if (!(await this.invitations.resetAddressCodeTries(address, at, INVITATION_CODE.resetIntervalMs))) {
      const message = 'This address was already cleared today';
      throw new HttpException(
        {
          message,
          errors: [{ field: 'invitation', code: 'invitations.errors.codeTriesResetToday', message }],
          error: 'Too Many Requests',
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.logger.log(`Invitation code tries cleared — invitation ${invitationId}, by ${requestedById}`);
  }
}
