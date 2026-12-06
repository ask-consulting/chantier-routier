import { Inject, Logger, UnauthorizedException } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { SESSIONS_PORT, SessionsPort } from '../../domain/ports/sessions.port';
import { RevokeOtherSessionsCommand, RevokeSessionCommand } from './revoke-session.command';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ends one of the person's sessions — the whole chain, and its access tokens
 * with it (the guard asks whether the session stands). Someone else's session
 * and one that does not exist get the same 404. The session asking may end
 * itself: that is signing out, and the client treats it so.
 */
@CommandHandler(RevokeSessionCommand)
export class RevokeSessionHandler implements ICommandHandler<RevokeSessionCommand> {
  private readonly logger = new Logger(RevokeSessionHandler.name);

  constructor(@Inject(SESSIONS_PORT) private readonly sessions: SessionsPort) {}

  async execute({ accountId, sessionId }: RevokeSessionCommand): Promise<void> {
    if (!UUID.test(sessionId) || !(await this.sessions.revokeSessionOfPerson(accountId, sessionId))) {
      throw new ResourceNotFoundException('Session', sessionId);
    }
    this.logger.log(`Session ${sessionId} revoked by account ${accountId}`);
  }
}

/** Ends every other session of the person — never the one asking. */
@CommandHandler(RevokeOtherSessionsCommand)
export class RevokeOtherSessionsHandler implements ICommandHandler<RevokeOtherSessionsCommand> {
  private readonly logger = new Logger(RevokeOtherSessionsHandler.name);

  constructor(@Inject(SESSIONS_PORT) private readonly sessions: SessionsPort) {}

  async execute({ accountId, currentSessionId }: RevokeOtherSessionsCommand): Promise<void> {
    // Without its own session named, « the others » would be all of them.
    // A 401: the client renews — the new token names it — and asks again.
    if (!currentSessionId) {
      throw new UnauthorizedException('Invalid or expired access token');
    }
    await this.sessions.revokeOtherSessionsOfPerson(accountId, currentSessionId);
    this.logger.log(`Other sessions revoked by account ${accountId}, kept ${currentSessionId}`);
  }
}
