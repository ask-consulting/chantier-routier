import { Logger } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { InvitationIssuer } from '../services/invitation-issuer.service';
import { RequestInvitationCodeCommand } from './request-invitation-code.command';
import { reportError } from '@shared/error-tracking';

/**
 * « Send me the code » on an invitation's page (#126). Answers at once, the
 * same for every link: the work — finding the invitation, the limits, the
 * mail — runs after, so that a good link and a dead one cost the same and
 * say the same. A failure is logged by its kind, never with the link or the
 * code.
 */
@CommandHandler(RequestInvitationCodeCommand)
export class RequestInvitationCodeHandler implements ICommandHandler<RequestInvitationCodeCommand> {
  private readonly logger = new Logger(RequestInvitationCodeHandler.name);

  constructor(private readonly issuer: InvitationIssuer) {}

  async execute({ token }: RequestInvitationCodeCommand): Promise<void> {
    void this.issuer.sendCode(token).catch((error: unknown) => {
      this.logger.error(`Could not issue an invitation code: ${error instanceof Error ? error.name : 'unknown error'}`);
      reportError(error, 'invitation-code');
    });
  }
}
